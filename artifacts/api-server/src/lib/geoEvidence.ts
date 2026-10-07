import * as cheerio from "cheerio";
import { fetchText, listWebsitePages } from "./sitemapService";

// Use the same connection-time SSRF guard as the sitemap crawler.
export async function collectGeoEvidence(websiteId: number, domain: string) {
  const origin = new URL(/^https?:\/\//i.test(domain) ? domain : `https://${domain}`).origin;
  const host = new URL(origin).hostname;
  const inventory = await listWebsitePages(websiteId);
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
    limitations: ["Sample of at most six pages, not an exhaustive crawl.", "No external brand-mention or AI citation searches performed.", "Missing fetch results mean unavailable, not confirmed missing.", "No field Core Web Vitals measurement in this run."],
  };
}
