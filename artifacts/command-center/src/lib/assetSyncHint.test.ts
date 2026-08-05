import { describe, it, expect } from "vitest";
import {
  lastFullSyncCompletedAt,
  unmatchedAfterFullSync,
  type SyncJobLike,
  type WebsiteLike,
} from "./assetSyncHint";

const job = (over: Partial<SyncJobLike>): SyncJobLike => ({
  source: "all",
  status: "completed",
  completedAt: "2026-08-01T12:00:00.000Z",
  ...over,
});

const site = (over: Partial<WebsiteLike>): WebsiteLike => ({
  dataStatus: "new",
  createdAt: "2026-07-01T00:00:00.000Z",
  ...over,
});

describe("lastFullSyncCompletedAt", () => {
  it("returns null when no jobs exist", () => {
    expect(lastFullSyncCompletedAt([])).toBeNull();
  });

  it("ignores unrelated completed jobs (crawler, SERP, AI visibility, single-source)", () => {
    const jobs = [
      job({ source: "technical_crawler" }),
      job({ source: "serp_tracker" }),
      job({ source: "ai_visibility" }),
      job({ source: "google_search_console" }),
      job({ source: "google_analytics" }),
      job({ source: "cloudflare" }),
      job({ source: "bing" }),
      job({ source: "yandex" }),
    ];
    expect(lastFullSyncCompletedAt(jobs)).toBeNull();
  });

  it("ignores failed, running, and pending full syncs", () => {
    expect(
      lastFullSyncCompletedAt([
        job({ status: "failed" }),
        job({ status: "running", completedAt: null }),
        job({ status: "pending", completedAt: null }),
      ]),
    ).toBeNull();
  });

  it("ignores completed jobs without a completedAt timestamp", () => {
    expect(lastFullSyncCompletedAt([job({ completedAt: null })])).toBeNull();
  });

  it("returns the latest successful full sync among several", () => {
    const jobs = [
      job({ completedAt: "2026-08-01T12:00:00.000Z" }),
      job({ completedAt: "2026-08-03T12:00:00.000Z" }),
      job({ completedAt: "2026-08-02T12:00:00.000Z" }),
      job({ status: "failed", completedAt: "2026-08-04T12:00:00.000Z" }),
    ];
    expect(lastFullSyncCompletedAt(jobs)).toBe(
      new Date("2026-08-03T12:00:00.000Z").getTime(),
    );
  });
});

describe("unmatchedAfterFullSync", () => {
  const t = (iso: string) => new Date(iso).getTime();

  it("is false when no full sync has ever succeeded", () => {
    expect(unmatchedAfterFullSync(site({}), null)).toBe(false);
  });

  it("is false when the full sync finished before the asset was added", () => {
    expect(
      unmatchedAfterFullSync(
        site({ createdAt: "2026-08-02T00:00:00.000Z" }),
        t("2026-08-01T12:00:00.000Z"),
      ),
    ).toBe(false);
  });

  it("is true when a full sync succeeded after the asset was added and it is still new", () => {
    expect(
      unmatchedAfterFullSync(
        site({ createdAt: "2026-07-01T00:00:00.000Z" }),
        t("2026-08-01T12:00:00.000Z"),
      ),
    ).toBe(true);
  });

  it("is false for non-'new' statuses", () => {
    for (const dataStatus of ["synced", "syncing", "pending", "error"]) {
      expect(
        unmatchedAfterFullSync(site({ dataStatus }), t("2026-08-01T12:00:00.000Z")),
      ).toBe(false);
    }
  });
});
