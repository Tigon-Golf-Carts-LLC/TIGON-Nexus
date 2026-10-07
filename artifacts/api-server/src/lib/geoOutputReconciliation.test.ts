import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), release: vi.fn(), connect: vi.fn(), getFiles: vi.fn(), bucket: vi.fn(),
}));
vi.mock("@workspace/db", () => ({ pool: { connect: mocks.connect } }));
vi.mock("./backupStorage", () => ({ storageClient: { bucket: mocks.bucket } }));
import { executionReferences, reconcileGeoOutputs } from "./geoOutputReconciliation";

const old = "2020-01-01T00:00:00Z";
function file(n: number, metadata: Record<string, unknown> = {}) {
  return {
    name: `private/geo-outputs/00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    metadata: { timeCreated: old, updated: old, generation: "12345678901234567", ...metadata },
    delete: vi.fn().mockResolvedValue(undefined),
  };
}
const live = { dryRun: false, exclusiveStorageConfirmed: true };
describe("conservative GEO output reconciliation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("PRIVATE_OBJECT_DIR", "/bucket/private/");
    mocks.connect.mockResolvedValue({ query: mocks.query, release: mocks.release });
    mocks.bucket.mockReturnValue({ getFiles: mocks.getFiles });
    mocks.getFiles.mockResolvedValue([[], null]);
    mocks.query.mockResolvedValue({ rows: [] });
  });
  it("defaults to dry-run, paginates, and uses the exact namespace", async () => {
    const a = file(1), b = file(2);
    mocks.getFiles.mockResolvedValueOnce([[a], { pageToken: "next" }]).mockResolvedValueOnce([[b], null]);
    const report = await reconcileGeoOutputs();
    expect(report.candidates).toHaveLength(2);
    expect(report.deleted).toEqual([]);
    expect(a.delete).not.toHaveBeenCalled();
    expect(mocks.bucket).toHaveBeenCalledWith("bucket");
    expect(mocks.getFiles).toHaveBeenLastCalledWith({
      prefix: "private/geo-outputs/", autoPaginate: false, maxResults: 500, pageToken: "next",
    });
    expect(mocks.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it("protects every saved execution reference, including nested/legacy shapes", async () => {
    const a = file(1), b = file(2), c = file(3);
    mocks.getFiles.mockResolvedValue([[a, b, c], null]);
    mocks.query.mockImplementation(async (sql: string) => ({
      rows: sql === "SELECT execution FROM geo_runs" ? [
        { execution: { outputs: [{ storagePath: `/bucket/${a.name}` }] } },
        { execution: [{ extra: { outputs: [{ storagePath: `bucket/${b.name}` }] } }] },
      ] : [],
    }));
    const report = await reconcileGeoOutputs(live);
    expect(report.referenced).toBe(2);
    expect(a.delete).not.toHaveBeenCalled();
    expect(b.delete).not.toHaveBeenCalled();
    expect(c.delete).toHaveBeenCalledWith({ ifGenerationMatch: "12345678901234567" });
    expect(report.deleted).toEqual([`bucket/${c.name}`]);
    const queries = mocks.query.mock.calls.map(([s]) => s);
    expect(queries.indexOf("LOCK TABLE geo_runs IN SHARE ROW EXCLUSIVE MODE")).toBeLessThan(
      queries.indexOf("SELECT execution FROM geo_runs"));
  });
  it("skips the entire job for active runs, including long-running uploads", async () => {
    const a = file(1);
    mocks.getFiles.mockResolvedValue([[a], null]);
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("pg_locks") ? [{}] : [] }));
    expect((await reconcileGeoOutputs(live)).skippedActiveRuns).toBe(true);
    expect(a.delete).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalledWith("SELECT execution FROM geo_runs");
    expect(mocks.query).toHaveBeenLastCalledWith("ROLLBACK");
  });
  it("retains young, recently changed, timestamp-less, and generation-less files", async () => {
    const recent = new Date().toISOString();
    const files = [
      file(1, { timeCreated: recent }), file(2, { updated: recent }),
      file(3, { timeCreated: undefined }), file(4, { updated: "bad" }),
      file(5, { generation: undefined }), file(6, { updated: "2999-01-01" }),
    ];
    mocks.getFiles.mockResolvedValue([files, null]);
    const report = await reconcileGeoOutputs(live);
    expect(report.recentOrUnsafe).toBe(6);
    for (const f of files) expect(f.delete).not.toHaveBeenCalled();
  });
  it("retains unrelated and unrecognized names even if listing returns them", async () => {
    const files = [file(1), file(2), file(3)];
    files[0].name = "private/geo-outputs-other/00000000-0000-4000-8000-000000000001";
    files[1].name = "private/geo-outputs/nested/00000000-0000-4000-8000-000000000002";
    files[2].name = "private/geo-outputs/readme";
    mocks.getFiles.mockResolvedValue([files, null]);
    expect((await reconcileGeoOutputs(live)).recentOrUnsafe).toBe(3);
    for (const f of files) expect(f.delete).not.toHaveBeenCalled();
  });
  it("fails closed on a later listing-page failure", async () => {
    const a = file(1);
    mocks.getFiles.mockResolvedValueOnce([[a], { pageToken: "next" }]).mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(reconcileGeoOutputs(live)).rejects.toThrow("storage unavailable");
    expect(a.delete).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
  });
  it.each(["SELECT execution FROM geo_runs", "LOCK TABLE geo_runs IN SHARE ROW EXCLUSIVE MODE"])(
    "fails closed when database operation fails: %s", async (failedSql) => {
      const a = file(1);
      mocks.getFiles.mockResolvedValue([[a], null]);
      mocks.query.mockImplementation(async (sql) => {
        if (sql === failedSql) throw new Error("database unavailable");
        return { rows: [] };
      });
      await expect(reconcileGeoOutputs(live)).rejects.toThrow("database unavailable");
      expect(a.delete).not.toHaveBeenCalled();
      expect(mocks.release).toHaveBeenCalledOnce();
    },
  );
  it("reports partial deletion failures without claiming they were deleted", async () => {
    const a = file(1), b = file(2);
    a.delete.mockRejectedValue(new Error("generation changed"));
    mocks.getFiles.mockResolvedValue([[a, b], null]);
    const report = await reconcileGeoOutputs(live);
    expect(report.failures).toEqual([{ path: `bucket/${a.name}`, error: "generation changed" }]);
    expect(report.deleted).toEqual([`bucket/${b.name}`]);
  });
  it("requires explicit environment isolation and a minimum safety window", async () => {
    await expect(reconcileGeoOutputs({ dryRun: false })).rejects.toThrow("exclusively");
    for (const safetyWindowMs of [0, -1, NaN, Infinity, 3600000]) {
      await expect(reconcileGeoOutputs({ safetyWindowMs })).rejects.toThrow("24 hours");
    }
    expect(mocks.getFiles).not.toHaveBeenCalled();
  });
  it("refuses an oversized inventory before any deletion", async () => {
    const a = file(1);
    mocks.getFiles.mockResolvedValue([Array(10001).fill(a), null]);
    await expect(reconcileGeoOutputs(live)).rejects.toThrow("10000-object");
    expect(a.delete).not.toHaveBeenCalled();
  });
  it("accepts null and partial metadata without dropping nested references", () => {
    expect([...executionReferences([null, { unknown: { storagePath: "/bucket/private/file" } }])])
      .toEqual(["bucket/private/file"]);
  });
});
