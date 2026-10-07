import { describe, it, expect, vi, beforeEach } from "vitest";
const fetchSnapshot = vi.hoisted(() => vi.fn());
vi.mock("./sitemapService", () => ({ fetchSnapshot }));
import { collectToolkitInputs } from "./geoToolkitInputs";

describe("toolkit collection limits", () => {
  beforeEach(() => fetchSnapshot.mockReset());
  it("uses the guarded fetch with the site's host restriction and a bounded URL list", async () => {
    fetchSnapshot.mockResolvedValue({ text: "body", status: 200, url: "https://example.com", headers: {} });
    const result = await collectToolkitInputs({ origin: "https://example.com", pages: Array.from({ length: 30 }, (_, i) => ({ url: `https://example.com/${i}` })) });
    expect(fetchSnapshot).toHaveBeenCalledTimes(12);
    for (const call of fetchSnapshot.mock.calls) expect(call.slice(1)).toEqual(["example.com", 12000]);
    expect(Object.keys(result.snapshots)).toHaveLength(12);
  });
  it("never turns missing or failed responses into successful evidence", async () => {
    fetchSnapshot.mockResolvedValue(null);
    await expect(collectToolkitInputs({ origin: "https://example.com", pages: [] })).rejects.toThrow("Homepage");
    fetchSnapshot.mockResolvedValue({ text: "denied", status: 403 });
    await expect(collectToolkitInputs({ origin: "https://example.com", pages: [] })).rejects.toThrow("Homepage");
  });
  it("bounds the total uploaded snapshot bytes", async () => {
    fetchSnapshot.mockResolvedValue({ text: "x".repeat(2_000_000), status: 200 });
    await expect(collectToolkitInputs({ origin: "https://example.com", pages: [] })).rejects.toThrow("4 MB");
  });
});
