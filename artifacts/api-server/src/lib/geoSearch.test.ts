import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGeoSearch, geoSearchPlan, parseGeoSearch, safeEvidenceUrl } from "./geoSearch";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
type SearchItems = NonNullable<NonNullable<NonNullable<Parameters<typeof parseGeoSearch>[0]["tasks"]>[number]["result"]>[number]["items"]>;
const response = (items: SearchItems, cost = 0.002) => ({ tasks: [{ status_code: 20000, cost, result: [{ items }] }] });

describe("external GEO evidence", () => {
  it("bounds searches and uses the upstream brand sources", () => {
    const plan = geoSearchPlan('Brand "name"');
    expect(plan).toHaveLength(8);
    expect(plan.map((p) => p.platform)).toEqual(expect.arrayContaining(["youtube.com", "reddit.com", "wikipedia.org", "wikidata.org", "linkedin.com"]));
  });
  it("never treats organic results as AI citations", () => {
    const check = parseGeoSearch(response([{ type: "organic", url: "https://example.com" }]), "Google AI Overviews", "brand", "example.com");
    expect(check.status).toBe("unavailable");
    expect(check.siteCited).toBeNull();
    expect(check.sources).toEqual([]);
    expect(check.costUsd).toBe(0.002);
  });
  it("retains all real citations, including nested references, and matches domain boundaries", () => {
    const check = parseGeoSearch(response([{ type: "ai_overview", references: [{ url: "https://example.com.evil.test" }], items: [{ references: [{ url: "https://www.example.com/page", title: "Source" }] }] }]), "Google AI Overviews", "brand", "example.com");
    expect(check.status).toBe("observed");
    expect(check.sources).toHaveLength(2);
    expect(check.siteCited).toBe(true);
    const other = parseGeoSearch(response([{ type: "ai_overview", references: [{ url: "https://notexample.com" }] }]), "Google AI Overviews", "brand", "example.com");
    expect(other.siteCited).toBe(false);
  });
  it("distinguishes empty samples from failed tasks and retains billed cost on failures", () => {
    expect(parseGeoSearch(response([]), "reddit.com", "brand", "example.com").status).toBe("no_results");
    const failed = parseGeoSearch({ tasks: [{ status_code: 50000, cost: 0.001 }] }, "reddit.com", "brand", "example.com");
    expect(failed.status).toBe("unavailable");
    expect(failed.costUsd).toBe(0.001);
    expect(parseGeoSearch({ tasks: [{ status_code: 20000 }] }, "reddit.com", "brand", "example.com").costUsd).toBeNull();
  });
  it("rejects unsafe links and off-platform search hits", () => {
    expect(safeEvidenceUrl("javascript:alert(1)")).toBeNull();
    expect(safeEvidenceUrl("https://user:password@example.com")).toBeNull();
    const check = parseGeoSearch(response([{ type: "organic", url: "https://reddit.com.evil.test" }, { type: "organic", url: "https://www.reddit.com/r/test" }]), "reddit.com", "brand", "example.com");
    expect(check.sources).toHaveLength(1);
  });
  it("does not spend when credentials are missing", async () => {
    vi.stubEnv("DATAFORSEO_LOGIN", "");
    vi.stubEnv("DATAFORSEO_PASSWORD", "");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const result = await fetchGeoSearch("reddit.com", "brand", "example.com");
    expect(result.status).toBe("unavailable");
    expect(result.costUsd).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("makes one bounded request and never retries a failure", async () => {
    vi.stubEnv("DATAFORSEO_LOGIN", "test"); vi.stubEnv("DATAFORSEO_PASSWORD", "test");
    const fetch = vi.fn().mockRejectedValue(new Error("timeout")); vi.stubGlobal("fetch", fetch);
    expect((await fetchGeoSearch("reddit.com", "brand", "example.com")).costUsd).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)[0].depth).toBe(10);
  });
});
