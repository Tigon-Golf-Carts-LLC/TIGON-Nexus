import * as cheerio from "cheerio";
import net from "node:net";
import { lookup } from "node:dns/promises";
import { logger } from "./logger";

// ── Real on-page / link crawler ──────────────────────────────────────────────
// BFS from the homepage over same-host pages, bounded by depth + a page cap.
// Each fetched page yields on-page findings and parsed JSON-LD structured data.

export type Severity = "critical" | "high" | "medium" | "low";
export type IssueType =
  | "broken_link"
  | "redirect_chain"
  | "missing_title"
  | "duplicate_title"
  | "missing_meta_description"
  | "duplicate_meta_description"
  | "missing_h1"
  | "noindex_with_traffic"
  | "orphan_page"
  | "oversized_image";

export type SchemaType =
  | "product"
  | "local_business"
  | "faq"
  | "review"
  | "breadcrumb"
  | "organization";
export type SdStatus = "valid" | "warning" | "error";

export type CrawlFinding = {
  issueType: IssueType;
  severity: Severity;
  pageUrl: string;
  detail: string;
};

export type SdFinding = {
  pageUrl: string;
  schemaType: SchemaType;
  status: SdStatus;
  message: string;
};

export type CrawlResult = {
  pagesCrawled: number;
  /** URLs actually fetched (homepage first), for downstream CWV sampling. */
  pages: string[];
  findings: CrawlFinding[];
  structuredData: SdFinding[];
};

const PAGE_TIMEOUT_MS = 15_000;
const MAX_PAGES_CAP = 40;
const MAX_LINK_CHECKS = 25;
const MAX_IMAGE_CHECKS = 10;
const OVERSIZED_IMAGE_BYTES = 1_000_000;
const UA = "TigonNexusBot/1.0 (Technical SEO Health)";

function sameHost(a: URL, b: URL): boolean {
  return a.host === b.host;
}

function stripHash(u: URL): string {
  u.hash = "";
  return u.toString();
}

const MAX_REDIRECT_HOPS = 6;

// ── SSRF guardrails ──────────────────────────────────────────────────────────
// The crawler issues server-side requests to externally-supplied domains, so it
// must never be coaxed into probing loopback/private/link-local addresses (e.g.
// 169.254.169.254 cloud metadata). We resolve each host and reject private IPs
// before every outbound request, including each redirect hop. Note: this is
// defense-in-depth, not a hard DNS-rebinding guarantee (resolve-then-connect
// TOCTOU remains); domains here originate from the curated websites table.
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local (incl. metadata)
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80")) return true; // link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return false;
}

async function isSafeUrl(raw: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (!host) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return false;
  }
  if (net.isIP(host)) return !isPrivateIp(host);
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

/**
 * Fetch a page, following redirects manually so we can both count hops (for
 * redirect-chain detection) and re-validate each hop's host against the SSRF
 * guard. Returns the final response's HTML (only when it is OK + HTML) plus the
 * number of redirect hops taken.
 */
async function fetchPage(url: string): Promise<{
  status: number;
  html: string | null;
  robotsHeader: string | null;
  hops: number;
}> {
  let current = url;
  let hops = 0;
  for (let i = 0; i <= MAX_REDIRECT_HOPS; i++) {
    if (!(await isSafeUrl(current))) {
      return { status: 0, html: null, robotsHeader: null, hops };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
    try {
      const res = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          return { status: res.status, html: null, robotsHeader: res.headers.get("x-robots-tag"), hops };
        }
        try {
          current = new URL(loc, current).toString();
        } catch {
          return { status: res.status, html: null, robotsHeader: null, hops };
        }
        hops++;
        continue;
      }
      const robotsHeader = res.headers.get("x-robots-tag");
      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok || !ct.includes("html")) {
        return { status: res.status, html: null, robotsHeader, hops };
      }
      return { status: res.status, html: await res.text(), robotsHeader, hops };
    } catch {
      return { status: 0, html: null, robotsHeader: null, hops };
    } finally {
      clearTimeout(timer);
    }
  }
  // Exceeded the hop budget — treat as a redirect chain (no usable body).
  return { status: 0, html: null, robotsHeader: null, hops };
}

/** HEAD-check a URL; returns status (0 on network error) and content-length. */
async function headCheck(
  url: string,
): Promise<{ status: number; contentLength: number | null }> {
  if (!(await isSafeUrl(url))) return { status: 0, contentLength: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": UA },
    });
    const cl = res.headers.get("content-length");
    return { status: res.status, contentLength: cl ? Number(cl) : null };
  } catch {
    return { status: 0, contentLength: null };
  } finally {
    clearTimeout(timer);
  }
}

// ── Structured-data validation ───────────────────────────────────────────────
function typeList(node: Record<string, unknown>): string[] {
  const t = node["@type"];
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === "string");
  return [];
}

function classify(types: string[]): SchemaType | null {
  const set = types.map((t) => t.toLowerCase());
  if (set.some((t) => t === "product")) return "product";
  if (set.some((t) => t.includes("business") || t === "store" || t === "restaurant"))
    return "local_business";
  if (set.some((t) => t === "faqpage")) return "faq";
  if (set.some((t) => t === "review")) return "review";
  if (set.some((t) => t === "breadcrumblist")) return "breadcrumb";
  if (set.some((t) => t === "organization")) return "organization";
  return null;
}

function has(node: Record<string, unknown>, key: string): boolean {
  const v = node[key];
  return v != null && !(Array.isArray(v) && v.length === 0) && v !== "";
}

function validateNode(
  node: Record<string, unknown>,
  type: SchemaType,
): { status: SdStatus; message: string } {
  switch (type) {
    case "product": {
      const offers = node.offers as Record<string, unknown> | undefined;
      const price =
        offers && (has(offers, "price") || has(offers, "lowPrice"));
      if (!offers || !price)
        return { status: "error", message: "Product schema is missing required 'offers.price' — blocks rich results." };
      if (!has(node, "aggregateRating"))
        return { status: "warning", message: "Product schema is missing the recommended 'aggregateRating' field." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
    case "local_business": {
      if (!has(node, "address"))
        return { status: "error", message: "LocalBusiness schema is missing required 'address' — blocks rich results." };
      if (!has(node, "openingHours") && !has(node, "openingHoursSpecification"))
        return { status: "warning", message: "LocalBusiness schema is missing 'openingHours'." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
    case "faq": {
      const me = node.mainEntity;
      if (!me || (Array.isArray(me) && me.length === 0))
        return { status: "error", message: "FAQPage schema has malformed or empty 'mainEntity' markup." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
    case "review": {
      if (!has(node, "reviewRating"))
        return { status: "error", message: "Review schema is missing required 'reviewRating' — blocks rich results." };
      if (!has(node, "author"))
        return { status: "warning", message: "Review schema is missing 'author'." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
    case "breadcrumb": {
      const items = node.itemListElement;
      if (!items || (Array.isArray(items) && items.length === 0))
        return { status: "error", message: "BreadcrumbList 'itemListElement' is empty." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
    case "organization": {
      const url = node.url;
      if (typeof url === "string" && url.length > 0) {
        try {
          new URL(url);
        } catch {
          return { status: "error", message: "Organization schema has an invalid 'url' value." };
        }
      }
      if (!has(node, "logo"))
        return { status: "warning", message: "Organization schema is missing 'logo'." };
      return { status: "valid", message: "Valid — eligible for rich results." };
    }
  }
}

/** Flatten JSON-LD (handles @graph and arrays) into candidate nodes. */
function collectNodes(parsed: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(parsed)) {
    for (const item of parsed) collectNodes(item, out);
    return;
  }
  if (parsed && typeof parsed === "object") {
    const node = parsed as Record<string, unknown>;
    if (Array.isArray(node["@graph"])) {
      collectNodes(node["@graph"], out);
    }
    if (node["@type"]) out.push(node);
  }
}

function parseStructuredData(
  $: cheerio.CheerioAPI,
  pageUrl: string,
): SdFinding[] {
  const findings: SdFinding[] = [];
  const seen = new Set<SchemaType>();
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    if (!raw.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return; // skip malformed blocks rather than guess a type
    }
    const nodes: Record<string, unknown>[] = [];
    collectNodes(parsed, nodes);
    for (const node of nodes) {
      const type = classify(typeList(node));
      if (!type || seen.has(type)) continue;
      seen.add(type);
      const { status, message } = validateNode(node, type);
      findings.push({ pageUrl, schemaType: type, status, message });
    }
  });
  return findings;
}

// ── Main crawl ───────────────────────────────────────────────────────────────
export async function crawlSiteReal(
  domain: string,
  crawlDepth: number,
  opts: { hasTraffic: boolean; ratePerMin: number },
): Promise<CrawlResult> {
  const findings: CrawlFinding[] = [];
  const structuredData: SdFinding[] = [];

  let origin: URL;
  try {
    origin = new URL(`https://${domain}/`);
  } catch {
    return { pagesCrawled: 0, pages: [], findings, structuredData };
  }

  const maxDepth = Math.max(1, crawlDepth);
  const maxPages = Math.min(MAX_PAGES_CAP, Math.max(5, crawlDepth * 8));
  const msPerPage = opts.ratePerMin > 0 ? 60_000 / opts.ratePerMin : 0;

  const queue: { url: string; depth: number }[] = [
    { url: stripHash(origin), depth: 0 },
  ];
  const visited = new Set<string>();
  const fetched: string[] = []; // pages that returned HTML (homepage first)
  const titles = new Map<string, string[]>(); // title -> pageUrls
  const metas = new Map<string, string[]>(); // meta description -> pageUrls
  const inbound = new Map<string, number>(); // pageUrl -> inbound internal links
  const internalLinks = new Set<string>(); // all discovered internal link targets
  let imageChecks = 0;

  while (queue.length > 0 && visited.size < maxPages) {
    const { url, depth } = queue.shift()!;
    if (visited.has(url)) continue;
    visited.add(url);

    if (msPerPage > 0 && visited.size > 1) {
      await new Promise((r) => setTimeout(r, msPerPage));
    }

    const { html, robotsHeader, hops } = await fetchPage(url);

    if (hops >= 3) {
      findings.push({
        issueType: "redirect_chain",
        severity: "medium",
        pageUrl: url,
        detail: `${url} resolves through a ${hops}-hop redirect chain.`,
      });
    }
    if (!html) continue;
    fetched.push(url);

    const $ = cheerio.load(html);

    // ── On-page checks ──
    const title = $("title").first().text().trim();
    if (!title) {
      findings.push({
        issueType: "missing_title",
        severity: "high",
        pageUrl: url,
        detail: `${url} is missing a <title> tag.`,
      });
    } else {
      titles.set(title, [...(titles.get(title) ?? []), url]);
    }

    const metaDesc = ($("meta[name='description']").attr("content") ?? "").trim();
    if (!metaDesc) {
      findings.push({
        issueType: "missing_meta_description",
        severity: "low",
        pageUrl: url,
        detail: `${url} is missing a meta description.`,
      });
    } else {
      metas.set(metaDesc, [...(metas.get(metaDesc) ?? []), url]);
    }

    if ($("h1").length === 0) {
      findings.push({
        issueType: "missing_h1",
        severity: "medium",
        pageUrl: url,
        detail: `${url} has no <h1> heading.`,
      });
    }

    const metaRobots = ($("meta[name='robots']").attr("content") ?? "").toLowerCase();
    const headerRobots = (robotsHeader ?? "").toLowerCase();
    if (metaRobots.includes("noindex") || headerRobots.includes("noindex")) {
      findings.push({
        issueType: "noindex_with_traffic",
        severity: opts.hasTraffic ? "critical" : "high",
        pageUrl: url,
        detail: opts.hasTraffic
          ? `${url} carries a noindex directive but the site is receiving organic traffic.`
          : `${url} carries a noindex directive (excluded from search).`,
      });
    }

    // ── Structured data ──
    structuredData.push(...parseStructuredData($, url));

    // ── Image size sampling ──
    if (imageChecks < MAX_IMAGE_CHECKS) {
      const imgs: string[] = [];
      $("img[src]").each((_, el) => {
        const src = $(el).attr("src");
        if (src) imgs.push(src);
      });
      for (const src of imgs.slice(0, 3)) {
        if (imageChecks >= MAX_IMAGE_CHECKS) break;
        let abs: string;
        try {
          abs = new URL(src, url).toString();
        } catch {
          continue;
        }
        imageChecks++;
        const { contentLength } = await headCheck(abs);
        if (contentLength != null && contentLength > OVERSIZED_IMAGE_BYTES) {
          findings.push({
            issueType: "oversized_image",
            severity: "low",
            pageUrl: url,
            detail: `${url} loads an image larger than 1 MB (${Math.round(
              contentLength / 1024,
            )} KB).`,
          });
        }
      }
    }

    // ── Link discovery (BFS + broken-link candidates) ──
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href");
      if (!href) return;
      let target: URL;
      try {
        target = new URL(href, url);
      } catch {
        return;
      }
      if (target.protocol !== "http:" && target.protocol !== "https:") return;
      if (!sameHost(origin, target)) return;
      const norm = stripHash(target);
      internalLinks.add(norm);
      inbound.set(norm, (inbound.get(norm) ?? 0) + (norm === url ? 0 : 1));
      if (
        !visited.has(norm) &&
        depth + 1 <= maxDepth &&
        visited.size + queue.length < maxPages
      ) {
        queue.push({ url: norm, depth: depth + 1 });
      }
    });
  }

  // ── Cross-page: duplicate titles / metas ──
  for (const [, urls] of titles) {
    if (urls.length > 1) {
      for (const u of urls) {
        findings.push({
          issueType: "duplicate_title",
          severity: "medium",
          pageUrl: u,
          detail: `Title tag on ${u} is duplicated across ${urls.length} pages.`,
        });
      }
    }
  }
  for (const [, urls] of metas) {
    if (urls.length > 1) {
      for (const u of urls) {
        findings.push({
          issueType: "duplicate_meta_description",
          severity: "low",
          pageUrl: u,
          detail: `Meta description on ${u} is duplicated across ${urls.length} pages.`,
        });
      }
    }
  }

  // ── Orphan pages: crawled (non-home) pages with no inbound internal links ──
  const homeUrl = stripHash(origin);
  for (const u of visited) {
    if (u === homeUrl) continue;
    if ((inbound.get(u) ?? 0) === 0) {
      findings.push({
        issueType: "orphan_page",
        severity: "medium",
        pageUrl: u,
        detail: `${u} has no internal links pointing to it (orphan page).`,
      });
    }
  }

  // ── Broken links: HEAD-check a bounded sample of discovered internal links ──
  const linkSample = [...internalLinks].filter((u) => !visited.has(u)).slice(0, MAX_LINK_CHECKS);
  for (const link of linkSample) {
    const { status } = await headCheck(link);
    if (status === 404 || status === 410) {
      findings.push({
        issueType: "broken_link",
        severity: "high",
        pageUrl: link,
        detail: `Internal link target ${link} returns HTTP ${status}.`,
      });
    }
  }

  logger.info(
    { domain, pagesCrawled: visited.size, findings: findings.length },
    "Real site crawl complete",
  );

  return { pagesCrawled: visited.size, pages: fetched, findings, structuredData };
}
