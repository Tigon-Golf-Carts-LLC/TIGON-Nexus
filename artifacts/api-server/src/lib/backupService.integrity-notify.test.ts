import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// This suite locks the contract that a FAILED scheduled backup-integrity check
// is delivered through the existing multi-channel alert fan-out (email/Slack),
// respecting per-user notification preferences and severity thresholds — while
// an inconclusive (environment-limited) result NEVER notifies.
//
// Unlike the other backup suites it does NOT mock alertService: it exercises the
// real createAlert -> fanoutDelivery path so the test fails if backup-integrity
// alerts ever stop reaching email/Slack. Only the ORM layer, drizzle helpers and
// pure side-effect helpers (audit log / logger / crypto) are faked, and the very
// first shell call (CREATE DATABASE) is forced to fail so the scratch-DB restore
// path is inconclusive on demand.

type Row = Record<string, unknown>;

const hoisted = vi.hoisted(() => ({
  // Unique sentinels so the db mock can discriminate which table a query targets.
  TBL: {
    backupRuns: { _t: "backup_runs" },
    alerts: { _t: "alerts" },
    alertDeliveries: { _t: "alert_deliveries" },
    notificationPreferences: { _t: "notification_preferences" },
    uptimeChecks: { _t: "uptime_checks" },
    users: { _t: "users" },
    websites: { _t: "websites" },
    websiteDailyMetrics: { _t: "website_daily_metrics" },
    connections: { _t: "connections" },
    socialPostTargets: { _t: "social_post_targets" },
    syncJobs: { _t: "sync_jobs" },
    appSettings: { _t: "app_settings" },
  },
  state: {
    // The newest completed backup row returned to runScheduledIntegrityCheck and
    // getBackupFile.
    row: undefined as Row | undefined,
    // Team members + their notification preferences driving the fan-out.
    users: [] as Row[],
    prefs: [] as Row[],
    // Captured side effects.
    alertInserts: [] as Row[],
    deliveries: [] as Row[],
  },
}));


// A chainable, awaitable query result. where/orderBy/limit are no-ops that return
// the same object; awaiting it resolves to the configured rows.
function makeResult(rows: unknown[]) {
  const chain: Record<string, unknown> = {
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

function rowsFor(table: unknown): unknown[] {
  if (table === hoisted.TBL.backupRuns) return hoisted.state.row ? [hoisted.state.row] : [];
  if (table === hoisted.TBL.alerts) return []; // dedupe: never an existing open alert
  if (table === hoisted.TBL.users) return hoisted.state.users;
  if (table === hoisted.TBL.notificationPreferences) return hoisted.state.prefs;
  if (table === hoisted.TBL.websites) return []; // no starred sites in these tests
  return [];
}

vi.mock("@workspace/db", () => ({
  db: {
    query: {
      backupRunsTable: { findFirst: async () => hoisted.state.row },
      appSettingsTable: {
        // A configured (encrypted) Slack webhook so slack delivery is "sent".
        findFirst: async () => ({ valueEncrypted: "enc" }),
      },
    },
    select: () => ({ from: (table: unknown) => makeResult(rowsFor(table)) }),
    insert: (table: unknown) => ({
      values: (vals: Row | Row[]) => {
        if (table === hoisted.TBL.alerts) {
          const built = { id: 9001, status: "open", ...(vals as Row) };
          hoisted.state.alertInserts.push(built);
          return {
            returning: async () => [built],
            then: (r: (v: unknown) => unknown) => Promise.resolve([built]).then(r),
          };
        }
        if (table === hoisted.TBL.alertDeliveries) {
          hoisted.state.deliveries.push(...(vals as Row[]));
        }
        return {
          returning: async () => [],
          then: (r: (v: unknown) => unknown) => Promise.resolve(undefined).then(r),
        };
      },
    }),
    update: () => ({
      set: () => ({ where: async () => undefined }),
    }),
  },
  backupRunsTable: hoisted.TBL.backupRuns,
  alertsTable: hoisted.TBL.alerts,
  alertDeliveriesTable: hoisted.TBL.alertDeliveries,
  notificationPreferencesTable: hoisted.TBL.notificationPreferences,
  uptimeChecksTable: hoisted.TBL.uptimeChecks,
  usersTable: hoisted.TBL.users,
  websitesTable: hoisted.TBL.websites,
  websiteDailyMetricsTable: hoisted.TBL.websiteDailyMetrics,
  connectionsTable: hoisted.TBL.connections,
  socialPostTargetsTable: hoisted.TBL.socialPostTargets,
  syncJobsTable: hoisted.TBL.syncJobs,
  appSettingsTable: hoisted.TBL.appSettings,
}));

// drizzle helpers only build SQL fragments the mocked db ignores.
vi.mock("drizzle-orm", () => {
  const noop = (...args: unknown[]) => ({ args });
  return { and: noop, eq: noop, desc: noop, ne: noop, gte: noop, inArray: noop, lt: noop, sql: noop };
});

vi.mock("./auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("./logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("./crypto", () => ({ decrypt: () => "https://hooks.slack.test/abc" }));

// Force CREATE DATABASE (the first shell call) to fail so the scratch-DB restore
// path is inconclusive (environment-limited) on demand.
vi.mock("node:child_process", () => ({
  execFile: (
    _file: string,
    _args: unknown,
    options: unknown,
    callback: unknown,
  ) => {
    const cb = (typeof options === "function" ? options : callback) as (
      err: Error | null,
    ) => void;
    process.nextTick(() =>
      cb(Object.assign(new Error("permission denied to create database"), { code: 1 })),
    );
    return {};
  },
}));

import { runScheduledIntegrityCheck } from "./backupService";

let tmpDir: string;
let existingDump: string;
const MISSING_DUMP = "/nonexistent/path/gone.dump";

function completedRow(filePath: string): Row {
  return {
    id: 42,
    status: "completed",
    trigger: "schedule",
    fileName: path.basename(filePath),
    filePath,
    sizeBytes: 10,
    tableCount: 0,
    verified: true,
    verifiedAt: new Date(),
    errorMessage: null,
    startedAt: new Date(),
    completedAt: new Date(),
    createdByEmail: null,
  };
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-notify-test-"));
  existingDump = path.join(tmpDir, "ok.dump");
  await fs.writeFile(existingDump, "placeholder");
});

afterAll(async () => {
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  hoisted.state.alertInserts = [];
  hoisted.state.deliveries = [];
  // Three users with distinct preferences:
  // - admin: email + slack opted in, critical threshold -> full delivery
  // - viewer: channels off -> in_app only (prefs respected)
  // - muted: backup_integrity muted -> no delivery at all
  hoisted.state.users = [
    { id: 1, email: "admin@tigongolfcarts.com" },
    { id: 2, email: "viewer@tigongolfcarts.com" },
    { id: 3, email: "muted@tigongolfcarts.com" },
  ];
  hoisted.state.prefs = [
    {
      userId: 1,
      channelInApp: true,
      channelEmail: true,
      channelSlack: true,
      minSeverity: "critical",
      mutedTypes: [],
      starredSitesOnly: false,
    },
    {
      userId: 2,
      channelInApp: true,
      channelEmail: false,
      channelSlack: false,
      minSeverity: "medium",
      mutedTypes: [],
      starredSitesOnly: false,
    },
    {
      userId: 3,
      channelInApp: true,
      channelEmail: true,
      channelSlack: true,
      minSeverity: "medium",
      mutedTypes: ["backup_integrity"],
      starredSitesOnly: false,
    },
  ];
});

describe("scheduled backup-integrity check notifications", () => {
  it("delivers a failure to email + Slack respecting per-user preferences", async () => {
    // Newest backup's dump file is gone -> restoreBackupCheck throws -> failure.
    hoisted.state.row = completedRow(MISSING_DUMP);

    const result = await runScheduledIntegrityCheck({ triggeredBy: "manual" });

    expect(result.integrityOk).toBe(false);
    expect(result.alerted).toBe(true);

    // A single critical backup_integrity alert was raised.
    expect(hoisted.state.alertInserts).toHaveLength(1);
    expect(hoisted.state.alertInserts[0]).toMatchObject({
      type: "backup_integrity",
      severity: "critical",
    });

    const byUser = (uid: number) =>
      hoisted.state.deliveries.filter((d) => d.userId === uid);

    // Admin opted into all channels -> in_app + email + slack, all "sent".
    const adminChannels = byUser(1).map((d) => d.channel).sort();
    expect(adminChannels).toEqual(["email", "in_app", "slack"]);
    const adminEmail = byUser(1).find((d) => d.channel === "email");
    const adminSlack = byUser(1).find((d) => d.channel === "slack");
    expect(adminEmail?.status).toBe("sent");
    expect(adminSlack?.status).toBe("sent");

    // Viewer turned email/slack off -> in_app only.
    expect(byUser(2).map((d) => d.channel)).toEqual(["in_app"]);

    // Muted user gets nothing for this alert type.
    expect(byUser(3)).toHaveLength(0);
  });

  it("does NOT notify when the result is inconclusive (environment-limited)", async () => {
    // Dump exists, but CREATE DATABASE is denied -> integrityOk null.
    hoisted.state.row = completedRow(existingDump);

    const result = await runScheduledIntegrityCheck({ triggeredBy: "manual" });

    expect(result.integrityOk).toBeNull();
    expect(result.alerted).toBe(false);
    expect(hoisted.state.alertInserts).toHaveLength(0);
    expect(hoisted.state.deliveries).toHaveLength(0);
  });

  it("does NOT notify when there is no completed backup to check", async () => {
    hoisted.state.row = undefined;

    const result = await runScheduledIntegrityCheck({ triggeredBy: "schedule" });

    expect(result.ran).toBe(false);
    expect(result.alerted).toBe(false);
    expect(hoisted.state.alertInserts).toHaveLength(0);
    expect(hoisted.state.deliveries).toHaveLength(0);
  });
});
