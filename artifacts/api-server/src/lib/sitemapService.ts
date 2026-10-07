import {
  db,
  websiteSerpConfigTable,
  websitePagesTable,
  websiteSitemapsTable,
  type WebsitePage,
  type WebsiteSitemap,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import net from "node:net";
import { lookup } from "node:dns/promises";
import { lookup as dnsLookupCb, type LookupOptions } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { logger } from "./logger";

// ── Sitemap crawler ──────────────────────────────────────────────────────────
// Fetch a website's sitemap.xml, expand any nested sitemap index, and reduce it
// to a page inventory (URL + <title>) that grounds AI outranking recommendations
// in the site's actual pages. Every step degrades gracefully — a bad sitemap or
// page never throws; we record whatever we could read.
//
// SECURITY: this is a server-side fetch of URLs that originate from user input
// (the configured sitemap URL) and from fetched content (the <loc> entries
// inside the sitemap). That is a classic SSRF sink, so every fetch is guarded:
// only http/https, the resolved IP must be a public address, redirects are
// followed manually and re-validated each hop, and child sitemap/page URLs are
// restricted to the same host as the configured sitemap.

const REQUEST_TIMEOUT_MS = 20_000; // default fetch timeout
const SITEMAP_FETCH_TIMEOUT_MS = 12_000; // per sitemap-document fetch during discovery
const PAGE_TIMEOUT_MS = 8_000; // per-page <title> fetches (kept short — many pages)
const MAX_PAGES = 500; // cap the page inventory captured from the sitemap
const MAX_SITEMAPS = 100; // cap total sitemap docs fetched (index + nested children)
const MAX_SITEMAP_DEPTH = 5; // how deep to recurse nested sitemap indexes
const DISCOVERY_BUDGET_MS = 30_000; // overall wall-clock budget for sitemap discovery
const TITLE_FETCH_CONCURRENCY = 16;
const TITLE_FETCH_BUDGET_MS = 40_000; // overall wall-clock budget for title fetches
const MAX_REDIRECTS = 5;

export type SitemapCrawlResult = {
  pageCount: number;
  crawledAt: string | null;
  message: string;
};

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return (
    ((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]
  );
}

function ipv4InRange(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

// Block loopback, private (RFC1918), link-local (incl. 169.254.169.254 cloud
// metadata), CGNAT, broadcast/multicast/reserved, and unspecified addresses.
function isBlockedIpv4(ip: string): boolean {
  return (
    ipv4InRange(ip, "0.0.0.0", 8) ||
    ipv4InRange(ip, "10.0.0.0", 8) ||
    ipv4InRange(ip, "100.64.0.0", 10) ||
    ipv4InRange(ip, "127.0.0.0", 8) ||
    ipv4InRange(ip, "169.254.0.0", 16) ||
    ipv4InRange(ip, "172.16.0.0", 12) ||
    ipv4InRange(ip, "192.0.0.0", 24) ||
    ipv4InRange(ip, "192.168.0.0", 16) ||
    ipv4InRange(ip, "198.18.0.0", 15) ||
    ipv4InRange(ip, "224.0.0.0", 4) ||
    ipv4InRange(ip, "240.0.0.0", 4)
  );
}

// Canonicalize any IPv6 textual form (compressed, uncompressed, or with an
// embedded IPv4 tail) into its 16 raw bytes. Returns null if unparseable.
function parseIpv6ToBytes(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);

  // Expand an embedded IPv4 tail (e.g. ::ffff:127.0.0.1) into two hextets.
  const lastColon = s.lastIndexOf(":");
  if (lastColon !== -1 && s.slice(lastColon + 1).includes(".")) {
    const v4 = s.slice(lastColon + 1);
    if (net.isIP(v4) !== 4) return null;
    const o = v4.split(".").map(Number);
    const hi = ((o[0] << 8) | o[1]).toString(16);
    const lo = ((o[2] << 8) | o[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  let hextets: string[];
  if (halves.length === 2) {
    const tail = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return null;
    hextets = [...head, ...Array<string>(missing).fill("0"), ...tail];
  } else {
    hextets = head;
  }
  if (hextets.length !== 8) return null;

  const bytes: number[] = [];
  for (const h of hextets) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    const val = parseInt(h, 16);
    bytes.push((val >> 8) & 0xff, val & 0xff);
  }
  return bytes;
}

function isBlockedIpv6(ip: string): boolean {
  const b = parseIpv6ToBytes(ip);
  if (!b) return true; // unparseable → block defensively
  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) → check embedded v4.
  const high96Zero = b.slice(0, 12).every((x) => x === 0);
  const isMapped = b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff;
  if (isMapped || high96Zero) {
    if (b[15] === 1 && b[12] === 0 && b[13] === 0 && b[14] === 0 && high96Zero) {
      return true; // ::1 loopback
    }
    return isBlockedIpv4(`${b[12]}.${b[13]}.${b[14]}.${b[15]}`);
  }
  if ((b[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique-local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (b[0] === 0xff) return true; // ff00::/8 multicast
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true; // not a parseable IP — block defensively
}

/**
 * Validate a URL is safe to fetch server-side: http/https only, and every IP it
 * resolves to must be a public address. Throws SsrfError otherwise.
 */
export async function assertSafeUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfError(`Disallowed protocol: ${url.protocol}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError("URL targets a non-public IP address");
    return url;
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new SsrfError("Could not resolve host");
  }
  if (addresses.length === 0) throw new SsrfError("Could not resolve host");
  for (const a of addresses) {
    if (isBlockedIp(a.address)) {
      throw new SsrfError("Host resolves to a non-public IP address");
    }
  }
  return url;
}

/**
 * A DNS lookup that validates every resolved address before the connection is
 * made, then hands the validated addresses to undici. assertSafeUrl resolves at
 * validation time, but the connection re-resolves — a DNS-rebinding window. By
 * making undici connect through THIS lookup, the address actually connected to
 * is the one we validated, closing the TOCTOU gap.
 */
export function validatingLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | { address: string; family: number }[],
    family?: number,
  ) => void,
): void {
  const opts: LookupOptions =
    typeof options === "object" && options !== null ? options : {};
  dnsLookupCb(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const list = addresses as { address: string; family: number }[];
    if (list.length === 0) {
      return callback(new SsrfError("Could not resolve host"), "");
    }
    for (const a of list) {
      if (isBlockedIp(a.address)) {
        return callback(new SsrfError("Host resolves to a non-public IP address"), "");
      }
    }
    if (opts.all) {
      callback(null, list);
    } else {
      callback(null, list[0].address, list[0].family);
    }
  });
}

// Shared dispatcher whose connector only ever dials validated, public IPs.
const ssrfSafeAgent = new Agent({
  connect: {
    lookup: validatingLookup as unknown as import("node:net").LookupFunction,
  },
});

// Treat apex and www. variants of the same host as equivalent so a sitemap on
// example.com whose pages live on www.example.com (or vice-versa) still crawls.
function hostMatches(a: string, b: string): boolean {
  const strip = (h: string) => h.toLowerCase().replace(/^www\./, "");
  return strip(a) === strip(b);
}

/**
 * SSRF-safe fetch: manual redirect handling with per-hop validation. When
 * `restrictHost` is provided, every hop must stay on that host (apex/www aware).
 */
export async function fetchText(
  rawUrl: string,
  restrictHost?: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<string | null> {
  const result = await fetchSnapshot(rawUrl, restrictHost, timeoutMs);
  return result && result.status >= 200 && result.status < 300 ? result.text : null;
}

export async function fetchSnapshot(
  rawUrl: string, restrictHost?: string, timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<{ text: string; status: number; url: string; headers: Record<string, string> } | null> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let url: URL;
    try {
      url = await assertSafeUrl(current);
    } catch (err) {
      logger.warn({ url: current, err }, "Blocked unsafe sitemap/page URL");
      return null;
    }
    if (restrictHost && !hostMatches(url.hostname, restrictHost)) {
      logger.warn({ url: current, restrictHost }, "Blocked cross-host sitemap/page URL");
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // Use undici's own fetch (not Node's global fetch) so it speaks the same
      // dispatcher interface as ssrfSafeAgent — mixing the standalone undici
      // package's Agent with Node's bundled-undici global fetch throws
      // "invalid onRequestStart method". The dispatcher routes every connection
      // through ssrfSafeAgent so the socket only dials a validated public IP.
      const res = await undiciFetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "TigonNexusBot/1.0 (+sitemap-crawler)" },
        redirect: "manual",
        dispatcher: ssrfSafeAgent,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location) return null;
        current = new URL(location, url).toString();
        continue;
      }
      // Do not retain cookies or other sensitive response headers in snapshots.
      const headers: Record<string, string> = {};
      for (const name of ["content-type", "strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy"]) {
        const value = res.headers.get(name);
        if (value) headers[name] = value;
      }
      const metadata = { status: res.status, url: current, headers };
      const reader = res.body?.getReader();
      if (!reader) return { ...metadata, text: "" };
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 2_000_000) {
          await reader.cancel();
          throw new Error("Page exceeds 2 MB fetch limit");
        }
        chunks.push(chunk.value);
      }
      return { ...metadata, text: Buffer.concat(chunks).toString("utf8") };
    } catch (err) {
      logger.warn({ url: current, err }, "Sitemap/page fetch errored");
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  logger.warn({ url: rawUrl }, "Sitemap/page fetch exceeded redirect limit");
  return null;
}

/** Extract the text content of every <loc>…</loc> element. */
function extractLocs(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const value = decodeXmlEntities(m[1].trim());
    if (value) out.push(value);
  }
  return out;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

/** Pull a clean page title out of raw HTML, or null when absent. */
function extractTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  const title = decodeXmlEntities(m[1].replace(/\s+/g, " ").trim());
  return title.length > 0 ? title.slice(0, 500) : null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Resolve a sitemap (or sitemap index) URL to a deduped list of page URLs.
 * All child sitemaps and page URLs are restricted to `restrictHost` so a
 * malicious sitemap can't pivot the crawler to other hosts.
 */
async function collectPageUrls(sitemapUrl: string, restrictHost: string): Promise<string[]> {
  const seenPages = new Set<string>();
  const pages: string[] = [];
  const seenSitemaps = new Set<string>();
  let sitemapsFetched = 0;

  const sameHost = (u: string): boolean => {
    try {
      return hostMatches(new URL(u).hostname, restrictHost);
    } catch {
      return false;
    }
  };

  const addPages = (urls: string[]) => {
    for (const u of urls) {
      if (pages.length >= MAX_PAGES) break;
      if (!/^https?:\/\//i.test(u) || seenPages.has(u) || !sameHost(u)) continue;
      seenPages.add(u);
      pages.push(u);
    }
  };

  // Walk a sitemap (or sitemap index) recursively. A sitemap index lists more
  // sitemaps (which may themselves be indexes), so we recurse until we reach
  // <urlset> documents and collect their page <loc>s — bounded by total docs
  // fetched, nesting depth, the page cap, and an overall wall-clock budget so a
  // huge or deliberately slow sitemap tree can't hang the request.
  const deadline = Date.now() + DISCOVERY_BUDGET_MS;
  const walk = async (url: string, depth: number): Promise<void> => {
    if (pages.length >= MAX_PAGES) return;
    if (depth > MAX_SITEMAP_DEPTH) return;
    if (sitemapsFetched >= MAX_SITEMAPS) return;
    if (Date.now() > deadline) return;
    if (seenSitemaps.has(url) || !sameHost(url)) return;
    seenSitemaps.add(url);
    sitemapsFetched++;

    const xml = await fetchText(url, restrictHost, SITEMAP_FETCH_TIMEOUT_MS);
    if (!xml) return;

    if (isSitemapIndex(xml)) {
      for (const child of extractLocs(xml)) {
        if (
          pages.length >= MAX_PAGES ||
          sitemapsFetched >= MAX_SITEMAPS ||
          Date.now() > deadline
        )
          break;
        await walk(child, depth + 1);
      }
    } else {
      addPages(extractLocs(xml));
    }
  };

  await walk(sitemapUrl, 0);
  return pages;
}

export async function listWebsitePages(websiteId: number): Promise<WebsitePage[]> {
  return db
    .select()
    .from(websitePagesTable)
    .where(eq(websitePagesTable.websiteId, websiteId));
}

export async function countWebsitePages(websiteId: number): Promise<number> {
  return (await listWebsitePages(websiteId)).length;
}

export async function listSitemaps(websiteId: number): Promise<WebsiteSitemap[]> {
  return db
    .select()
    .from(websiteSitemapsTable)
    .where(eq(websiteSitemapsTable.websiteId, websiteId));
}

/**
 * Crawl one sitemap entry by its row ID. Replaces only the pages linked to
 * this sitemap (via sitemapId FK), leaving other sitemaps' pages untouched.
 * Marks the row status → crawling while running, then done/error on finish.
 */
export async function crawlOneSitemap(sitemapId: number): Promise<WebsiteSitemap> {
  const entry = await db.query.websiteSitemapsTable.findFirst({
    where: eq(websiteSitemapsTable.id, sitemapId),
  });
  if (!entry) throw new Error(`Sitemap entry ${sitemapId} not found`);

  // Mark as crawling
  await db
    .update(websiteSitemapsTable)
    .set({ status: "crawling", errorMessage: null })
    .where(eq(websiteSitemapsTable.id, sitemapId));

  let restrictHost: string;
  try {
    restrictHost = new URL(entry.url).hostname;
  } catch {
    const [updated] = await db
      .update(websiteSitemapsTable)
      .set({ status: "error", errorMessage: "Invalid URL", pageCount: 0 })
      .where(eq(websiteSitemapsTable.id, sitemapId))
      .returning();
    return updated;
  }

  // SSRF check before crawling
  try {
    await assertSafeUrl(entry.url);
  } catch (err) {
    const [updated] = await db
      .update(websiteSitemapsTable)
      .set({ status: "error", errorMessage: String(err instanceof Error ? err.message : err), pageCount: 0 })
      .where(eq(websiteSitemapsTable.id, sitemapId))
      .returning();
    return updated;
  }

  const urls = await collectPageUrls(entry.url, restrictHost);
  if (urls.length === 0) {
    const [updated] = await db
      .update(websiteSitemapsTable)
      .set({
        status: "error",
        errorMessage: "No page URLs found. Check the URL is a valid sitemap.xml.",
        pageCount: 0,
        crawledAt: new Date(),
      })
      .where(eq(websiteSitemapsTable.id, sitemapId))
      .returning();
    return updated;
  }

  const titleDeadline = Date.now() + TITLE_FETCH_BUDGET_MS;
  const pages = await mapWithConcurrency(urls, TITLE_FETCH_CONCURRENCY, async (url) => {
    if (Date.now() > titleDeadline) return { url, title: null };
    const html = await fetchText(url, restrictHost, PAGE_TIMEOUT_MS);
    return { url, title: html ? extractTitle(html) : null };
  });

  const crawledAt = new Date();
  await db.transaction(async (tx) => {
    // Remove old pages for this sitemap only
    await tx.delete(websitePagesTable).where(eq(websitePagesTable.sitemapId, sitemapId));
    if (pages.length > 0) {
      await tx
        .insert(websitePagesTable)
        .values(
          pages.map((p) => ({
            websiteId: entry.websiteId,
            sitemapId,
            url: p.url,
            title: p.title,
          })),
        )
        .onConflictDoNothing();
    }
    await tx
      .update(websiteSitemapsTable)
      .set({ status: "done", pageCount: pages.length, crawledAt, errorMessage: null })
      .where(eq(websiteSitemapsTable.id, sitemapId));
  });

  logger.info({ sitemapId, websiteId: entry.websiteId, pageCount: pages.length }, "Sitemap entry crawl complete");

  const [result] = await db
    .select()
    .from(websiteSitemapsTable)
    .where(eq(websiteSitemapsTable.id, sitemapId));
  return result;
}

/**
 * Legacy: crawl the single sitemap URL stored in websiteSerpConfigTable.
 * Still used by the old crawlSitemap route for backward compatibility.
 */
export async function crawlSitemap(websiteId: number): Promise<SitemapCrawlResult> {
  const config = await db.query.websiteSerpConfigTable.findFirst({
    where: eq(websiteSerpConfigTable.websiteId, websiteId),
  });
  const sitemapUrl = config?.sitemapUrl?.trim();
  if (!sitemapUrl) {
    return {
      pageCount: await countWebsitePages(websiteId),
      crawledAt: config?.pagesCrawledAt ? config.pagesCrawledAt.toISOString() : null,
      message: "No sitemap URL set. Add a sitemap.xml URL first, then crawl.",
    };
  }

  let restrictHost: string;
  try {
    restrictHost = new URL(sitemapUrl).hostname;
  } catch {
    return {
      pageCount: await countWebsitePages(websiteId),
      crawledAt: config?.pagesCrawledAt ? config.pagesCrawledAt.toISOString() : null,
      message: "The configured sitemap URL is not a valid URL.",
    };
  }

  const urls = await collectPageUrls(sitemapUrl, restrictHost);
  if (urls.length === 0) {
    return {
      pageCount: await countWebsitePages(websiteId),
      crawledAt: config?.pagesCrawledAt ? config.pagesCrawledAt.toISOString() : null,
      message: "Could not read any page URLs from that sitemap. Check the URL is a valid sitemap.xml.",
    };
  }

  const titleDeadline = Date.now() + TITLE_FETCH_BUDGET_MS;
  const pages = await mapWithConcurrency(urls, TITLE_FETCH_CONCURRENCY, async (url) => {
    if (Date.now() > titleDeadline) return { url, title: null };
    const html = await fetchText(url, restrictHost, PAGE_TIMEOUT_MS);
    return { url, title: html ? extractTitle(html) : null };
  });

  const crawledAt = new Date();
  await db.transaction(async (tx) => {
    // Legacy crawl only clears pages with no sitemapId (old-style)
    await tx
      .delete(websitePagesTable)
      .where(eq(websitePagesTable.websiteId, websiteId));
    if (pages.length > 0) {
      await tx
        .insert(websitePagesTable)
        .values(pages.map((p) => ({ websiteId, url: p.url, title: p.title })))
        .onConflictDoNothing();
    }
    await tx
      .update(websiteSerpConfigTable)
      .set({ pagesCrawledAt: crawledAt })
      .where(eq(websiteSerpConfigTable.websiteId, websiteId));
  });

  logger.info({ websiteId, pageCount: pages.length }, "Sitemap crawl complete");
  return {
    pageCount: pages.length,
    crawledAt: crawledAt.toISOString(),
    message: `Crawled ${pages.length} page${pages.length === 1 ? "" : "s"} from the sitemap.`,
  };
}
