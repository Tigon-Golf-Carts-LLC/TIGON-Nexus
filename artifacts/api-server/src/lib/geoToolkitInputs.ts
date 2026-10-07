import { fetchSnapshot } from "./sitemapService";

export async function collectToolkitInputs(evidence: { origin: string; pages: { url: string }[] }) {
  const host = new URL(evidence.origin).hostname;
  const urls = [...new Set([evidence.origin, ...evidence.pages.map((p) => p.url),
    ...["robots.txt", "llms.txt", "llms-full.txt", "sitemap.xml", "sitemap_index.xml", "sitemap/"].map((p) => `${evidence.origin}/${p}`)])].slice(0, 12);
  const snapshots: Record<string, NonNullable<Awaited<ReturnType<typeof fetchSnapshot>>>> = {};
  let bytes = 0;
  for (const url of urls) {
    const snapshot = await fetchSnapshot(url, host, 12000);
    if (!snapshot) continue;
    bytes += Buffer.byteLength(snapshot.text);
    if (bytes > 4_000_000) throw new Error("Toolkit snapshot exceeds 4 MB limit; choose a smaller site sample.");
    snapshots[url] = snapshot;
  }
  if (!snapshots[evidence.origin] || snapshots[evidence.origin].status >= 400) throw new Error("Homepage could not be collected for toolkit execution.");
  return { ...evidence, snapshots };
}
