import { describe, it, expect, beforeEach, vi } from "vitest";

// ── Mocks ────────────────────────────────────────────────────────────────────
// checkBackupStaleness only touches db.select() over backup_runs plus the two
// alertService helpers, so mock a tiny filterable ORM layer and spy on alerts.

const hoisted = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  createAlert: vi.fn(async (_input: unknown) => ({ id: 1 })),
  resolveAlertsByDedupeKey: vi.fn(async () => 1),
}));

vi.mock("drizzle-orm", () => ({
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  isNotNull: (col: unknown) => ({ op: "isNotNull", col }),
  isNull: (col: unknown) => ({ op: "isNull", col }),
  desc: (col: unknown) => ({ op: "desc", col }),
  gte: () => ({ op: "gte" }),
  lte: () => ({ op: "lte" }),
  inArray: () => ({ op: "inArray" }),
  count: () => ({ op: "count" }),
}));

vi.mock("@workspace/db", () => {
  type Cond = {
    op: string;
    col?: string;
    val?: unknown;
    conds?: Cond[];
  };
  const matches = (row: Record<string, unknown>, cond?: Cond): boolean => {
    if (!cond) return true;
    if (cond.op === "and") return (cond.conds ?? []).every((c) => matches(row, c));
    if (cond.op === "eq") return row[cond.col as string] === cond.val;
    if (cond.op === "isNotNull") return row[cond.col as string] != null;
    return true;
  };
  const makeSelect = () => {
    let current = [...hoisted.rows];
    const builder = {
      from: () => builder,
      where(cond: Cond) {
        current = current.filter((r) => matches(r, cond));
        return builder;
      },
      orderBy(cond: Cond) {
        const col = cond.col as string;
        current = [...current].sort(
          (a, b) =>
            new Date(b[col] as string).getTime() -
            new Date(a[col] as string).getTime(),
        );
        return builder;
      },
      limit(n: number) {
        return Promise.resolve(current.slice(0, n));
      },
    };
    return builder;
  };
  // Column names double as string identifiers for the fake condition matcher.
  const backupRunsTable = {
    status: "status",
    storagePath: "storagePath",
    startedAt: "startedAt",
    completedAt: "completedAt",
  };
  return {
    db: { select: () => makeSelect() },
    backupRunsTable,
    integrityCheckRunsTable: {},
    appSettingsTable: {},
  };
});

vi.mock("./alertService", () => ({
  createAlert: hoisted.createAlert,
  resolveAlertsByDedupeKey: hoisted.resolveAlertsByDedupeKey,
}));
vi.mock("./auditLog", () => ({ writeAuditLog: vi.fn(async () => {}) }));
vi.mock("./backupStorage", () => ({
  backupStorageEnabled: () => false,
  uploadBackupToStorage: vi.fn(),
  downloadBackupFromStorage: vi.fn(),
  deleteBackupFromStorage: vi.fn(),
}));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  checkBackupStaleness,
  BACKUP_STALE_DEDUPE_KEY,
  BACKUP_STALENESS_THRESHOLD_MS,
} from "./backupService";

const NOW = new Date("2026-08-04T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function durableRun(completedHoursAgo: number): Record<string, unknown> {
  return {
    status: "completed",
    storagePath: `backups/dump-${completedHoursAgo}.dump`,
    startedAt: hoursAgo(completedHoursAgo + 0.1),
    completedAt: hoursAgo(completedHoursAgo),
  };
}

describe("checkBackupStaleness", () => {
  beforeEach(() => {
    hoisted.rows = [];
    hoisted.createAlert.mockClear();
    hoisted.resolveAlertsByDedupeKey.mockClear();
  });

  it("raises a critical deduped backup_integrity alert when no durable backup has ever existed", async () => {
    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(result.lastDurableAt).toBeNull();
    expect(result.alerted).toBe(true);
    expect(hoisted.createAlert).toHaveBeenCalledTimes(1);
    const input = hoisted.createAlert.mock.calls[0][0] as Record<string, unknown>;
    expect(input.type).toBe("backup_integrity");
    expect(input.severity).toBe("critical");
    expect(input.dedupeKey).toBe(BACKUP_STALE_DEDUPE_KEY);
    expect(hoisted.resolveAlertsByDedupeKey).not.toHaveBeenCalled();
  });

  it("alerts when the newest durable backup is older than 48h", async () => {
    hoisted.rows = [durableRun(49)];

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(result.lastDurableAt).toBe(hoursAgo(49).toISOString());
    expect(hoisted.createAlert).toHaveBeenCalledTimes(1);
  });

  it("ignores completed runs without a storagePath (local-only backups are not durable)", async () => {
    hoisted.rows = [
      // Fresh, but never uploaded — must NOT count as durable.
      { status: "completed", storagePath: null, startedAt: hoursAgo(1), completedAt: hoursAgo(1) },
      durableRun(60),
    ];

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(result.lastDurableAt).toBe(hoursAgo(60).toISOString());
    expect(hoisted.createAlert).toHaveBeenCalledTimes(1);
  });

  it("ignores failed/running runs even if they have a storagePath", async () => {
    hoisted.rows = [
      { status: "running", storagePath: "x", startedAt: hoursAgo(1), completedAt: null },
      { status: "failed", storagePath: "y", startedAt: hoursAgo(2), completedAt: hoursAgo(2) },
    ];

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(result.lastDurableAt).toBeNull();
    expect(hoisted.createAlert).toHaveBeenCalledTimes(1);
  });

  it("does not alert and auto-resolves the staleness alert when a fresh durable backup exists", async () => {
    hoisted.rows = [durableRun(2)];

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(false);
    expect(result.alerted).toBe(false);
    expect(result.resolved).toBe(1);
    expect(hoisted.createAlert).not.toHaveBeenCalled();
    expect(hoisted.resolveAlertsByDedupeKey).toHaveBeenCalledWith(
      BACKUP_STALE_DEDUPE_KEY,
      expect.any(String),
    );
  });

  it("treats a backup exactly at the 48h boundary as stale", async () => {
    hoisted.rows = [
      {
        status: "completed",
        storagePath: "z",
        startedAt: new Date(NOW.getTime() - BACKUP_STALENESS_THRESHOLD_MS - 1000),
        completedAt: new Date(NOW.getTime() - BACKUP_STALENESS_THRESHOLD_MS),
      },
    ];

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(hoisted.createAlert).toHaveBeenCalledTimes(1);
  });

  it("reports alerted=false when an open staleness alert already exists (deduped)", async () => {
    hoisted.createAlert.mockResolvedValueOnce(null as never);

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(true);
    expect(result.alerted).toBe(false);
  });

  it("never throws — a db failure is swallowed and reported as not-stale", async () => {
    hoisted.rows = null as unknown as Record<string, unknown>[]; // makes select blow up

    const result = await checkBackupStaleness(NOW);

    expect(result.stale).toBe(false);
    expect(result.alerted).toBe(false);
    expect(hoisted.createAlert).not.toHaveBeenCalled();
  });
});
