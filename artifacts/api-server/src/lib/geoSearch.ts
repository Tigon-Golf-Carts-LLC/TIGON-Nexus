import { dataForSeoConfigured, normalizeDomain } from "./dataForSeo";

export const GEO_SEARCH_LIMIT = 8;
// Conservative estimate for eight depth-10 Live Advanced tasks; no retries.
export const GEO_SEARCH_ESTIMATE_USD = 0.08;
export const GEO_SEARCH_MODES = ["audit", "brands", "platforms"];
export type GeoSearchCheck = {
  platform: string; query: string; checkedAt: string;
  status: "observed" | "no_results" | "unavailable";
  reason?: string; costUsd: number | null;
  sources: { url: string; title: string; snippet: string; kind: "search" | "ai_citation" }[];
  siteCited?: boolean | null;
};

export function safeEvidenceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

export function geoSearchPlan(brand: string) {
  const term = `"${brand.replace(/["\r\n]/g, " ").slice(0, 120)}"`;
  return [
    ...["youtube.com", "reddit.com", "linkedin.com", "quora.com", "news.ycombinator.com", "wikipedia.org", "wikidata.org"]
      .map((platform) => ({ platform, query: `${term} site:${platform}` })),
    { platform: "Google AI Overviews", query: `What is ${brand.replace(/[\r\n]/g, " ").slice(0, 120)} known for?` },
  ];
}

type Item = {
  type?: string; url?: string; title?: string; description?: string;
  references?: Item[]; items?: Item[];
};
type Response = {
  cost?: number; tasks?: { status_code?: number; cost?: number; result?: { items?: Item[] }[] | null }[];
};

export function parseGeoSearch(data: Response, platform: string, query: string, domain: string): GeoSearchCheck {
  const task = data.tasks?.[0];
  const cost = task?.cost ?? data.cost;
  const base: GeoSearchCheck = {
    platform, query, checkedAt: new Date().toISOString(), status: "unavailable",
    costUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null, sources: [],
  };
  const items = task?.result?.[0]?.items;
  if (task?.status_code !== 20000 || !Array.isArray(items)) return { ...base, reason: "Provider did not return a complete search sample." };
  const ai = platform === "Google AI Overviews";
  const overview = items.find((i) => i.type === "ai_overview");
  if (ai && !overview) return { ...base, reason: "No AI Overview returned for this query; citation coverage is unavailable.", siteCited: null };
  const candidates: Item[] = [];
  const references = (item: Item) => {
    candidates.push(...(item.references ?? []));
    for (const nested of item.items ?? []) references(nested);
  };
  if (ai) references(overview!);
  else candidates.push(...items.filter((i) => i.type === "organic"));
  const sources: GeoSearchCheck["sources"] = [];
  for (const item of candidates) {
    const url = safeEvidenceUrl(item.url);
    if (!url || sources.some((s) => s.url === url)) continue;
    if (!ai) {
      const host = new URL(url).hostname;
      if (host !== platform && !host.endsWith(`.${platform}`)) continue;
    }
    sources.push({ url, title: (item.title ?? "").slice(0, 500), snippet: (item.description ?? "").slice(0, 1500), kind: ai ? "ai_citation" : "search" });
  }
  if (ai && !sources.length) return { ...base, reason: "AI Overview returned without usable citation URLs.", siteCited: null };
  const target = normalizeDomain(domain);
  return {
    ...base, sources, status: sources.length ? "observed" : "no_results",
    ...(ai ? { siteCited: sources.some((s) => {
      const host = new URL(s.url).hostname.replace(/^www\./, "");
      return host === target || host.endsWith(`.${target}`);
    }) } : {}),
  };
}

export async function fetchGeoSearch(platform: string, query: string, domain: string): Promise<GeoSearchCheck> {
  const unavailable = (reason: string): GeoSearchCheck => ({
    platform, query, checkedAt: new Date().toISOString(), status: "unavailable", reason, costUsd: null, sources: [],
  });
  if (!dataForSeoConfigured()) return { ...unavailable("DataForSEO credentials are not configured; no request made."), costUsd: 0 };
  try {
    const response = await fetch("https://api.dataforseo.com/v3/serp/google/organic/live/advanced", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.DATAFORSEO_LOGIN!.trim()}:${process.env.DATAFORSEO_PASSWORD!.trim()}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([{ keyword: query, location_code: 2840, language_code: "en", device: "desktop", depth: 10 }]),
    });
    if (!response.ok) return unavailable(`Search provider HTTP ${response.status}; billed cost unknown. Not retried.`);
    return parseGeoSearch(await response.json() as Response, platform, query, domain);
  } catch {
    return unavailable("Search request failed or timed out; billed cost unknown. Not retried.");
  }
}

/** Entity API results are kept separate from supplemental Google search hits. */
export async function fetchGeoEntity(platform: "Wikipedia API" | "Wikidata API", brand: string): Promise<GeoSearchCheck> {
  const base: GeoSearchCheck = { platform, query: brand, checkedAt: new Date().toISOString(), status: "unavailable", costUsd: 0, sources: [] };
  const wiki = platform === "Wikipedia API";
  const url = new URL(wiki ? "https://en.wikipedia.org/w/api.php" : "https://www.wikidata.org/w/api.php");
  url.search = new URLSearchParams(wiki
    ? { action: "query", list: "search", srsearch: brand, srlimit: "5", format: "json" }
    : { action: "wbsearchentities", search: brand, language: "en", limit: "5", format: "json" }).toString();
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(12000), headers: { "User-Agent": "Nexus-GEO/1.0 (brand entity research)" } });
    if (!response.ok) return { ...base, reason: `Entity API HTTP ${response.status}; not evidence of absence.` };
    const data = await response.json() as { error?: unknown; query?: { search?: { title: string; pageid: number }[] }; search?: { id: string; label: string; description?: string }[] };
    if (data.error || !(wiki ? Array.isArray(data.query?.search) : Array.isArray(data.search))) return { ...base, reason: "Entity API did not return a usable result." };
    const sources: GeoSearchCheck["sources"] = wiki
      ? data.query!.search!.filter((r) => Number.isSafeInteger(r.pageid) && typeof r.title === "string").map((r) => ({ url: `https://en.wikipedia.org/?curid=${r.pageid}`, title: r.title, snippet: "", kind: "search" }))
      : data.search!.filter((r) => /^Q\d+$/.test(r.id) && typeof r.label === "string").map((r) => ({ url: `https://www.wikidata.org/wiki/${r.id}`, title: r.label, snippet: r.description ?? "", kind: "search" }));
    return { ...base, status: sources.length ? "observed" : "no_results", sources, reason: "Entity search candidates require identity matching; zero results do not prove absence." };
  } catch { return { ...base, reason: "Entity API request failed or timed out; not evidence of absence." }; }
}
