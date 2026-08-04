/**
 * Unit tests for runSerpKeywordMovementAlerts.
 *
 * Covers:
 *  - Creates a keyword_movement alert when gained/lost keywords are present
 *  - Skips sites with no movement (gained === 0 && lost === 0)
 *  - Skips sites where getCompetitorMovements returns null (no history)
 *  - Atomic week-level dedupe: DB conflict (onConflictDoNothing) blocks a
 *    second insert for the same site/week — no race between concurrent runs
 *  - Payload includes top-3 gained and top-3 lost keyword detail
 *  - Even a prior RESOLVED alert blocks re-delivery (same dedupe key)
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// Shared mock state — hoisted so vi.mock factories can close over it
// ---------------------------------------------------------------------------
const hoisted = vi.hoisted(() => ({
  TBL: {
    serpConfig: { _t: "serp_config", enabled: "enabled", websiteId: "websiteId" },
    alerts: { _t: "alerts", dedupeKey: "dedupeKey", id: "id", status: "status" },
    alertDeliveries: { _t: "alert_deliveries" },
    notificationPreferences: { _t: "notification_preferences" },
    users: { _t: "users" },
    websites: { _t: "websites" },
    syncJobs: { _t: "sync_jobs" },
    appSettings: { _t: "app_settings" },
    uptimeChecks: { _t: "uptime_checks" },
    dailyMetrics: { _t: "daily_metrics" },
    connections: { _t: "connections" },
    socialPostTargets: { _t: "social_post_targets" },
  },
  state: {
    enabledConfigs: [] as { websiteId: number }[],
    // When true the alertsTable INSERT mock simulates a DB conflict
    // (onConflictDoNothing returns []).  Set per test to verify dedupe.
    conflictOnInsert: false,
    // Tracks every row that was successfully inserted into alertsTable.
    alertInserts: [] as Record<string, unknown>[],
    deliveries: [] as Record<string, unknown>[],
    syncJobInserts: [] as Record<string, unknown>[],
    // Allows per-call conflict control for concurrency tests.
    // When set, the Nth call conflicts (0-indexed).  -1 = no per-call control.
    conflictAtCallIndex: -1,
    alertInsertCallCount: 0,
  },
  movements: {
    result: null as Record<string, unknown> | null,
  },
}));

// ---------------------------------------------------------------------------
// Mock @workspace/db
// ---------------------------------------------------------------------------
vi.mock("@workspace/db", () => {
  const syncJobRow = { id: 1 };

  function makeSelectChain(rows: unknown[]) {
    const chain: Record<string, unknown> = {};
    chain["where"] = () => chain;
    chain["orderBy"] = () => chain;
    chain["limit"] = () => chain;
    chain["then"] = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject);
    return chain;
  }

  function rowsForSelect(table: unknown): unknown[] {
    if (table === hoisted.TBL.serpConfig) return hoisted.state.enabledConfigs;
    if (table === hoisted.TBL.users) return [];
    if (table === hoisted.TBL.notificationPreferences) return [];
    if (table === hoisted.TBL.websites) return [];
    return [];
  }

  return {
    db: {
      query: {
        appSettingsTable: { findFirst: async () => null },
      },
      select: vi.fn(() => ({
        from: (table: unknown) => makeSelectChain(rowsForSelect(table)),
      })),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
          if (table === hoisted.TBL.syncJobs) {
            hoisted.state.syncJobInserts.push(vals as Record<string, unknown>);
            return { returning: async () => [syncJobRow] };
          }

          if (table === hoisted.TBL.alerts) {
            // Simulate the partial unique index (onConflictDoNothing).
            // Returns [] on conflict, [row] on success.
            const callIdx = hoisted.state.alertInsertCallCount++;
            const isConflict =
              hoisted.state.conflictOnInsert ||
              (hoisted.state.conflictAtCallIndex >= 0 &&
                callIdx === hoisted.state.conflictAtCallIndex);

            const chain = {
              onConflictDoNothing: () => ({
                returning: async (): Promise<unknown[]> => {
                  if (isConflict) return [];
                  const row = { id: 9000 + callIdx, status: "open", ...(vals as Record<string, unknown>) };
                  hoisted.state.alertInserts.push(row);
                  return [row];
                },
              }),
              returning: async (): Promise<unknown[]> => {
                if (isConflict) return [];
                const row = { id: 9000 + callIdx, status: "open", ...(vals as Record<string, unknown>) };
                hoisted.state.alertInserts.push(row);
                return [row];
              },
            };
            return chain;
          }

          if (table === hoisted.TBL.alertDeliveries) {
            const rows = Array.isArray(vals) ? vals : [vals];
            hoisted.state.deliveries.push(...rows);
          }

          return {
            returning: async () => [],
            onConflictDoNothing: () => ({ returning: async () => [] }),
            then: (r: (v: unknown) => unknown) => Promise.resolve(undefined).then(r),
          };
        },
      }),
      update: () => ({
        set: () => ({ where: async () => undefined }),
      }),
      delete: () => ({ where: async () => undefined }),
    },

    // Table sentinels
    alertsTable: hoisted.TBL.alerts,
    alertDeliveriesTable: hoisted.TBL.alertDeliveries,
    notificationPreferencesTable: hoisted.TBL.notificationPreferences,
    uptimeChecksTable: hoisted.TBL.uptimeChecks,
    usersTable: hoisted.TBL.users,
    websitesTable: hoisted.TBL.websites,
    websiteDailyMetricsTable: hoisted.TBL.dailyMetrics,
    connectionsTable: hoisted.TBL.connections,
    socialPostTargetsTable: hoisted.TBL.socialPostTargets,
    syncJobsTable: hoisted.TBL.syncJobs,
    appSettingsTable: hoisted.TBL.appSettings,
    websiteSerpConfigTable: hoisted.TBL.serpConfig,
  };
});

// ---------------------------------------------------------------------------
// Mock drizzle-orm helpers
// ---------------------------------------------------------------------------
vi.mock("drizzle-orm", () => {
  const noop = (...args: unknown[]) => ({ args });
  return {
    eq: noop, and: noop, ne: noop, gte: noop, inArray: noop, lt: noop,
    desc: noop, asc: noop,
    sql: Object.assign(noop, { raw: noop }),
  };
});

// ---------------------------------------------------------------------------
// Mock side-effect helpers
// ---------------------------------------------------------------------------
vi.mock("./auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("./logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("./crypto", () => ({ decrypt: () => "https://hooks.slack.test/x", encrypt: () => "enc" }));

// ---------------------------------------------------------------------------
// Mock serpService
// ---------------------------------------------------------------------------
vi.mock("./serpService", () => ({
  getCompetitorMovements: vi.fn(async () => hoisted.movements.result),
}));

// ---------------------------------------------------------------------------
// Import under test (after all mocks are registered)
// ---------------------------------------------------------------------------
import { runSerpKeywordMovementAlerts } from "./alertService";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeMovements(gained: number, lost: number): Record<string, unknown> {
  const gainedMovements = Array.from({ length: gained }, (_, i) => ({
    keyword: `gained-kw-${i + 1}`,
    ourPreviousPosition: 10 + i,
    ourCurrentPosition: 5 + i,
    delta: -5,
    overtookDomain: i === 0 ? "rival.com" : null,
    overtookLabel: i === 0 ? "Rival" : null,
    overtookPreviousPosition: i === 0 ? 3 : null,
    overtookCurrentPosition: i === 0 ? 8 : null,
  }));
  const lostMovements = Array.from({ length: lost }, (_, i) => ({
    keyword: `lost-kw-${i + 1}`,
    ourPreviousPosition: 3 + i,
    ourCurrentPosition: 9 + i,
    delta: 6,
    takenByDomain: "rival.com",
    takenByLabel: "Rival",
    takenByPreviousPosition: 7,
    takenByCurrentPosition: 2,
  }));
  return {
    websiteId: 1,
    domain: "example.com",
    period: "week",
    fromDate: "2026-07-28",
    toDate: "2026-08-04",
    keywordsGained: gained,
    gainedMovements,
    keywordsLost: lost,
    movements: lostMovements,
    byCompetitor: [],
  };
}

beforeEach(() => {
  hoisted.state.enabledConfigs = [];
  hoisted.state.conflictOnInsert = false;
  hoisted.state.conflictAtCallIndex = -1;
  hoisted.state.alertInsertCallCount = 0;
  hoisted.state.alertInserts = [];
  hoisted.state.deliveries = [];
  hoisted.state.syncJobInserts = [];
  hoisted.movements.result = null;
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("runSerpKeywordMovementAlerts — no enabled sites", () => {
  it("returns 0 and creates no alerts when no sites have SERP scheduling enabled", async () => {
    hoisted.state.enabledConfigs = [];
    hoisted.movements.result = makeMovements(3, 2);

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(0);
    expect(hoisted.state.alertInserts).toHaveLength(0);
  });
});

describe("runSerpKeywordMovementAlerts — alert creation", () => {
  it("creates a keyword_movement alert when there are gained and lost keywords", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(4, 2);

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(1);
    expect(hoisted.state.alertInserts).toHaveLength(1);
    const alert = hoisted.state.alertInserts[0];
    expect(alert["type"]).toBe("keyword_movement");
    expect(alert["title"]).toMatch(/4 gained/);
    expect(alert["title"]).toMatch(/2 lost/);
    expect(alert["title"]).toMatch(/example\.com/);
  });

  it("stores top-3 gained and top-3 lost in the alert payload", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(5, 4);

    await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    const alert = hoisted.state.alertInserts[0];
    const payload = alert["payload"] as Record<string, unknown>;
    expect((payload["topGained"] as unknown[]).length).toBe(3);
    expect((payload["topLost"] as unknown[]).length).toBe(3);
    expect(payload["keywordsGained"]).toBe(5);
    expect(payload["keywordsLost"]).toBe(4);
    expect(payload["domain"]).toBe("example.com");
  });

  it("creates an alert even when only gained (lost === 0)", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(2, 0);

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(1);
    expect(hoisted.state.alertInserts[0]["type"]).toBe("keyword_movement");
  });

  it("creates an alert even when only lost (gained === 0)", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(0, 3);

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(1);
  });
});

describe("runSerpKeywordMovementAlerts — zero movement / no history", () => {
  it("skips the site and creates no alert when there are no gained or lost keywords", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(0, 0);

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(0);
    expect(hoisted.state.alertInserts).toHaveLength(0);
  });

  it("skips the site when getCompetitorMovements returns null (no history)", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 99 }];
    hoisted.movements.result = null;

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(0);
    expect(hoisted.state.alertInserts).toHaveLength(0);
  });
});

describe("runSerpKeywordMovementAlerts — DB-enforced week deduplication", () => {
  it("creates no alert when the partial unique index fires (same site/week already in DB)", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(3, 2);
    // Simulate DB conflict — same dedupe key already exists (even if resolved)
    hoisted.state.conflictOnInsert = true;

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(0);
    expect(hoisted.state.alertInserts).toHaveLength(0);
  });

  it("blocks re-delivery even when the prior same-week alert was resolved (status-agnostic via DB index)", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(5, 1);
    // The partial unique index doesn't care about status — any row blocks
    hoisted.state.conflictOnInsert = true;

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    expect(created).toBe(0);
    expect(hoisted.state.alertInserts).toHaveLength(0);
  });

  it("concurrent runs: only the first INSERT succeeds, the second is blocked by DB conflict", async () => {
    // Two enabled sites, but the second site's insert conflicts (simulates a
    // race where another process already inserted for that site this week).
    hoisted.state.enabledConfigs = [{ websiteId: 1 }, { websiteId: 2 }];
    hoisted.movements.result = makeMovements(2, 1);
    // The second alertsTable INSERT call (callIdx=1) conflicts
    hoisted.state.conflictAtCallIndex = 1;

    const created = await runSerpKeywordMovementAlerts({ triggeredBy: "test" });

    // Only site 1's alert was created; site 2's was blocked
    expect(created).toBe(1);
    expect(hoisted.state.alertInserts).toHaveLength(1);
  });

  it("two concurrent invocations: only the first call creates an alert", async () => {
    hoisted.state.enabledConfigs = [{ websiteId: 1 }];
    hoisted.movements.result = makeMovements(3, 2);
    // First invocation: call index 0 succeeds.
    // Second invocation: call index 1 conflicts (same dedupeKey already in DB).
    hoisted.state.conflictAtCallIndex = 1;

    // Run both "concurrently" (serial in JS, but testing the DB-level contract)
    const [c1, c2] = await Promise.all([
      runSerpKeywordMovementAlerts({ triggeredBy: "cron" }),
      runSerpKeywordMovementAlerts({ triggeredBy: "manual" }),
    ]);

    // Exactly one alert created across both runs
    expect(c1 + c2).toBe(1);
    expect(hoisted.state.alertInserts).toHaveLength(1);
  });
});
