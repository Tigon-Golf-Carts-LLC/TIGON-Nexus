import { describe, expect, it } from "vitest";
import {
  isZeroWorkRun,
  isStaleDate,
  isNeverIngestedOverdue,
  STALE_THRESHOLD_DAYS,
  MAX_EXPECTED_LAG_DAYS,
} from "./ingestionWatchdog";

describe("isZeroWorkRun", () => {
  it("alerts when work was configured but nothing processed", () => {
    expect(isZeroWorkRun(5, 0)).toBe(true);
    expect(isZeroWorkRun(1, 0)).toBe(true);
  });

  it("does not alert when nothing was configured (legit no-op pass)", () => {
    expect(isZeroWorkRun(0, 0)).toBe(false);
  });

  it("does not alert when work was processed", () => {
    expect(isZeroWorkRun(5, 5)).toBe(false);
    expect(isZeroWorkRun(5, 1)).toBe(false);
  });
});

describe("isStaleDate", () => {
  it("does NOT flag a site at the normal GSC reporting lag (healthy ingestion)", () => {
    // GSC ingests with a 3-day lag, so latest = today - 3 is a fresh, healthy run.
    expect(isStaleDate("2026-08-01", "2026-08-04")).toBe(false);
    expect(isStaleDate("2026-08-04", "2026-08-04")).toBe(false);
    // Even a couple of days beyond the lag stays within tolerance.
    expect(isStaleDate("2026-07-30", "2026-08-04")).toBe(false);
  });

  it("flags a genuinely overdue site (lag + stale allowance exceeded)", () => {
    // Threshold is 6 days (3-day lag + 3 stale days).
    expect(isStaleDate("2026-07-29", "2026-08-04")).toBe(true);
    expect(isStaleDate("2026-07-01", "2026-08-04")).toBe(true);
  });

  it("treats exactly the threshold age as stale", () => {
    expect(isStaleDate("2026-07-29", "2026-08-04", STALE_THRESHOLD_DAYS)).toBe(true);
    expect(STALE_THRESHOLD_DAYS).toBeGreaterThan(MAX_EXPECTED_LAG_DAYS);
  });

  it("ignores malformed dates instead of alerting", () => {
    expect(isStaleDate("not-a-date", "2026-08-04")).toBe(false);
  });
});

describe("isNeverIngestedOverdue", () => {
  const now = new Date("2026-08-04T12:00:00Z");

  it("flags an old site with no metrics when a metrics source is connected", () => {
    expect(isNeverIngestedOverdue(new Date("2026-07-01T00:00:00Z"), now, true)).toBe(true);
  });

  it("gives newly added sites an onboarding grace period", () => {
    expect(isNeverIngestedOverdue(new Date("2026-08-02T00:00:00Z"), now, true)).toBe(false);
  });

  it("never flags when no metrics source is connected (intentionally unconnected)", () => {
    expect(isNeverIngestedOverdue(new Date("2025-01-01T00:00:00Z"), now, false)).toBe(false);
  });
});
