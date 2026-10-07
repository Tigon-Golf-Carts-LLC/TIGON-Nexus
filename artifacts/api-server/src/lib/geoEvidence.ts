import * as cheerio from "cheerio";
import { fetchText, listWebsitePages } from "./sitemapService";
import { fetchGeoSearch, fetchGeoEntity, geoSearchPlan, GEO_SEARCH_ESTIMATE_USD, GEO_SEARCH_MODES, type GeoSearchCheck } from "./geoSearch";

export async function collectGeoExternalEvidence(
  domain: string, brand: string, mode: string, confirmed: boolean,
  persist: (evidence: GeoExternalEvidence) => Promise<void>,
) {
  const enabled = confirmed && GEO_SEARCH_MODES.includes(mode);
  const evidence: GeoExternalEvidence = {
    brand, estimatedCostUsd: enabled ? GEO_SEARCH_ESTIMATE_USD : 0,
    knownCostUsd: 0, costComplete: true, checks: [],
    limitations: [
      "US English desktop, one query per source; results are a sample, not total brand coverage.",
      "Search snippets are discovery evidence, not verified sentiment, audience metrics, or proof of an official account.",
      "Wikipedia/Wikidata Google search hits are supplemental; inspect the separate entity API candidates and verify brand identity. Never override an API candidate with an empty Google sample.",
      "AI Overview citations describe only this query at this time, not other AI products or recommendation share.",
    ],
  };
  if (enabled) {
    for (const platform of ["Wikipedia API", "Wikidata API"] as const) {
      evidence.checks.push(await fetchGeoEntity(platform, brand));
      await persist(evidence);
    }
  }
  for (const { platform, query } of geoSearchPlan(brand)) {
    const budgetAvailable = evidence.costComplete && evidence.knownCostUsd < GEO_SEARCH_ESTIMATE_USD;
    const check: GeoSearchCheck = enabled && budgetAvailable ? await fetchGeoSearch(platform, query, domain) : {
      platform, query, checkedAt: new Date().toISOString(), status: "unavailable", costUsd: 0, sources: [],
      reason: enabled ? "Remaining queries stopped because cost is unknown or the estimated budget was reached." : "External searches were not selected and cost-confirmed for this mode.",
    };
    evidence.checks.push(check);
    if (enabled) {
      evidence.knownCostUsd += check.costUsd ?? 0;
      evidence.costComplete &&= check.costUsd !== null;
    }
    // Preserve paid evidence and authoritative costs even if subsequent analysis fails.
    await persist(evidence);
  }
  for (const platform of ["ChatGPT", "Perplexity", "Gemini", "Bing Copilot"]) {
    evidence.checks.push({ platform, query: "", checkedAt: new Date().toISOString(), status: "unavailable", costUsd: null, sources: [], reason: "No live citation connector configured for this product. Readiness analysis is not a citation check." });
  }
  await persist(evidence);
  return evidence;
}

export type GeoExternalEvidence = {
  brand: string; estimatedCostUsd: number; knownCostUsd: number; costComplete: boolean;
  checks: GeoSearchCheck[]; limitations: string[];
};

// Use the same connection-time SSRF guard as the sitemap crawler.
export async function collectGeoEvidence(websiteId: number | null, domain: string) {
  const origin = new URL(/^https?:\/\//i.test(domain) ? domain : `https://${domain}`).origin;
  const host = new URL(origin).hostname;
  const inventory = websiteId ? await listWebsitePages(websiteId) : [];
  const urls = [...new Set([origin, ...inventory.map((p) => p.url)])].filter((u) => {
    try { return new URL(u).hostname.replace(/^www\./, "") === host.replace(/^www\./, ""); }
    catch { return false; }
  }).slice(0, 6);
  const pages = [];
  for (const url of urls) {
    const html = await fetchText(url, host, 12000);
    if (html === null) { pages.push({ url, error: "Page could not be fetched; not evidence of absence." }); continue; }
    const $ = cheerio.load(html);
    const schemas = $('script[type="application/ld+json"]').map((_, e) => $(e).text()).get();
    $("script, style, nav, footer").remove();
    pages.push({
      url, title: $("title").text(), description: $('meta[name="description"]').attr("content"),
      canonical: $('link[rel="canonical"]').attr("href"), robots: $('meta[name="robots"]').attr("content"),
      headings: $("h1,h2,h3").map((_, e) => $(e).text()).get().slice(0, 50),
      text: $("body").text().replace(/\s+/g, " ").slice(0, 16000),
      schemas: schemas.map((s) => s.slice(0, 5000)).slice(0, 10),
    });
  }
  const [robots, llms] = await Promise.all([
    fetchText(`${origin}/robots.txt`, host, 12000),
    fetchText(`${origin}/llms.txt`, host, 12000),
  ]);
  return {
    fetchedAt: new Date().toISOString(), origin, pages,
    robots: robots?.slice(0, 25000) ?? null, llms: llms?.slice(0, 15000) ?? null,
    sitemapInventory: inventory.slice(0, 300).map((p) => ({ url: p.url, title: p.title })),
    limitations: ["Sample of at most six pages, not an exhaustive crawl.", "External brand and citation checks are recorded separately; unavailable is not evidence of absence.", "Missing fetch results mean unavailable, not confirmed missing.", "No field Core Web Vitals measurement in this run."],
  };
}
