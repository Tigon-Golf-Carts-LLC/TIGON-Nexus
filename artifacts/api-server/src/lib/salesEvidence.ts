import * as cheerio from "cheerio";
import { fetchText, assertSafeUrl } from "./sitemapService";

export type SalesEvidence = { url: string; status: "observed" | "unavailable"; text: string };

export async function salesUrl(input: string) {
  const url = await assertSafeUrl(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  url.hash = "";
  return url.href;
}

export async function collectSalesEvidence(url: string): Promise<SalesEvidence[]> {
  const host = new URL(url).hostname;
  const result: SalesEvidence[] = [];
  const urls = [url];
  for (let index = 0; index < urls.length && index < 3; index++) {
    const current = urls[index];
    try {
      const html = await fetchText(current, host, 15000);
      if (!html) throw new Error("Page unavailable");
      const $ = cheerio.load(html);
      $("script, style, noscript, svg, iframe").remove();
      const text = $("body").text().replace(/\s+/g, " ").trim().slice(0, 9000);
      result.push({ url: current, status: text ? "observed" : "unavailable", text });
      if (index === 0) {
        for (const path of ["about", "contact"]) {
          const link = $("a[href]").toArray().map(a => $(a).attr("href")!)
            .find(href => { try { const parsed = new URL(href, url); return parsed.hostname === host && parsed.protocol === new URL(url).protocol && parsed.pathname.toLowerCase().includes(path); } catch { return false; } });
          const next = new URL(link ?? `/${path}`, url);
          next.hash = "";
          if (!urls.includes(next.href)) urls.push(next.href);
        }
      }
    } catch {
      result.push({ url: current, status: "unavailable", text: "" });
    }
  }
  return result;
}
