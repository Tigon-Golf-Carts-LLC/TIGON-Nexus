import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./sitemapService", () => ({ fetchText: vi.fn(), listWebsitePages: vi.fn() }));
vi.mock("./geoSearch", async (importOriginal) => ({
  ...await importOriginal<typeof import("./geoSearch")>(),
  fetchGeoSearch: vi.fn(), fetchGeoEntity: vi.fn(),
}));
import { collectGeoExternalEvidence } from "./geoEvidence";
import { fetchGeoSearch, fetchGeoEntity } from "./geoSearch";
beforeEach(() => { vi.clearAllMocks(); });
describe("GEO search consent and persistence", () => {
  it("makes no calls without separate consent or for unsupported modes", async () => {
    for (const [mode, consent] of [["brands", false], ["skill", true]] as const) {
      const evidence = await collectGeoExternalEvidence("example.com", "Brand", mode, consent, vi.fn());
      expect(evidence.checks.every((c) => c.status === "unavailable")).toBe(true);
    }
    expect(fetchGeoSearch).not.toHaveBeenCalled();
    expect(fetchGeoEntity).not.toHaveBeenCalled();
  });
  it("saves each cost and stops spending after unknown billing", async () => {
    vi.mocked(fetchGeoEntity).mockResolvedValue({ platform: "Wikipedia API", query: "Brand", checkedAt: "", status: "no_results", costUsd: 0, sources: [] });
    vi.mocked(fetchGeoSearch).mockResolvedValueOnce({ platform: "youtube.com", query: "Brand", checkedAt: "", status: "observed", costUsd: 0.002, sources: [] })
      .mockResolvedValueOnce({ platform: "reddit.com", query: "Brand", checkedAt: "", status: "unavailable", costUsd: null, sources: [] });
    const snapshots: unknown[] = [];
    const evidence = await collectGeoExternalEvidence("example.com", "Brand", "brands", true, async (e) => { snapshots.push(JSON.parse(JSON.stringify(e))); });
    expect(fetchGeoSearch).toHaveBeenCalledTimes(2);
    expect(evidence.knownCostUsd).toBe(0.002);
    expect(evidence.costComplete).toBe(false);
    expect(snapshots.length).toBeGreaterThan(8);
    expect(evidence.checks.find((c) => c.platform === "ChatGPT")?.status).toBe("unavailable");
  });
});
