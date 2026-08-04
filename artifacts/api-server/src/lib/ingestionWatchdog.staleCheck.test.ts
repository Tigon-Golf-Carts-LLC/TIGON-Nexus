/**
 * Integration-level coverage for runStaleDataCheck with mocked DB and alert
 * dependencies: stale sites alert, healthy-lag sites don't, never-ingested
 * sites raise one portfolio alert (only when a connection exists), and one
 * site's failure doesn't abort evaluation of the rest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createAlert = vi.fn(async (input: unknown, _actor?: unknown) => ({
  id: 1,
  ...(input as object),
}));
vi.mock("./alertService", () => ({
  createAlert: (input: unknown, actor?: unknown) => createAlert(input, actor),
}));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Table sentinels + a chainable, awaitable query builder whose result is
// resolved from the state below when the query is awaited.
const websiteDailyMetricsTable = {
  name: "metrics",
  websiteId: "websiteId",
  date: "date",
  source: "source",
};
const websitesTable = {
  name: "websites",
  id: "id",
  domain: "domain",
  createdAt: "createdAt",
};
const connectionsTable = { name: "connections", id: "id", platform: "platform" };
const syncJobsTable = { name: "sync_jobs", id: "id" };

interface QueryState {
  metricsRows: { websiteId: number; latestDate: string }[];
  siteDomainRows: { domain: string }[][]; // consumed in order per .where() lookup
  connectionRows: { id: number }[];
  allSiteRows: { id: number; domain: string; createdAt: Date }[];
}
const state: QueryState = {
  metricsRows: [],
  siteDomainRows: [],
  connectionRows: [],
  allSiteRows: [],
};

function makeBuilder() {
  let table: { name: string } | null = null;
  let hasWhere = false;
  const resolve = () => {
    if (table === websiteDailyMetricsTable) return state.metricsRows;
    if (table === connectionsTable) return state.connectionRows;
    if (table === websitesTable) {
      return hasWhere ? (state.siteDomainRows.shift() ?? []) : state.allSiteRows;
    }
    return [];
  };
  const b: Record<string, unknown> = {};
  b["from"] = (t: { name: string }) => ((table = t), b);
  b["where"] = () => ((hasWhere = true), b);
  b["groupBy"] = () => b;
  b["then"] = (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
    Promise.resolve().then(resolve).then(onOk, onErr);
  return b;
}

const db = {
  execute: vi.fn(async () => ({})),
  select: vi.fn(() => makeBuilder()),
  insert: vi.fn(() => ({
    values: vi.fn(() => ({ returning: vi.fn(async () => [{ id: 42 }]) })),
  })),
  update: vi.fn(() => ({
    set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
  })),
};

vi.mock("@workspace/db", () => ({
  db,
  websiteDailyMetricsTable,
  websitesTable,
  connectionsTable,
  syncJobsTable,
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  inArray: vi.fn(),
  sql: Object.assign((..._a: unknown[]) => ({}), { raw: vi.fn() }),
}));

const { runStaleDataCheck } = await import("./ingestionWatchdog");

const today = new Date().toISOString().slice(0, 10);
function daysAgoStr(n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

beforeEach(() => {
  createAlert.mockClear();
  createAlert.mockImplementation(async (input: unknown) => ({ id: 1, ...(input as object) }));
  state.metricsRows = [];
  state.siteDomainRows = [];
  state.connectionRows = [];
  state.allSiteRows = [];
});

describe("runStaleDataCheck", () => {
  it("alerts stale sites but not sites at the normal reporting lag", async () => {
    state.metricsRows = [
      { websiteId: 1, latestDate: daysAgoStr(10) }, // stale
      { websiteId: 2, latestDate: daysAgoStr(3) }, // healthy GSC lag
    ];
    state.siteDomainRows = [[{ domain: "stale.com" }]];
    const created = await runStaleDataCheck();
    expect(created).toBe(1);
    expect(createAlert).toHaveBeenCalledTimes(1);
    const input = createAlert.mock.calls[0][0] as Record<string, unknown>;
    expect(input["dedupeKey"]).toBe("ingestion_stalled:stale:1");
    expect(input["websiteId"]).toBe(1);
  });

  it("raises one portfolio alert for never-ingested sites past the grace period, only when a connection exists", async () => {
    const oldSite = { id: 3, domain: "never.com", createdAt: new Date("2020-01-01") };
    const newSite = { id: 4, domain: "brand-new.com", createdAt: new Date() };
    state.allSiteRows = [oldSite, newSite];

    // No Google connection → intentionally unconnected, no alert.
    state.connectionRows = [];
    expect(await runStaleDataCheck()).toBe(0);
    expect(createAlert).not.toHaveBeenCalled();

    // With a connection → exactly one portfolio-level alert, only for the old site.
    state.connectionRows = [{ id: 9 }];
    expect(await runStaleDataCheck()).toBe(1);
    expect(createAlert).toHaveBeenCalledTimes(1);
    const input = createAlert.mock.calls[0][0] as Record<string, unknown>;
    expect(input["dedupeKey"]).toBe("ingestion_stalled:never_ingested");
    expect(input["value"]).toBe(1);
    expect((input["payload"] as Record<string, unknown>)["websiteIds"]).toEqual([3]);
  });

  it("keeps evaluating later sites (and never-ingested detection) when one site's alert fails", async () => {
    state.metricsRows = [
      { websiteId: 1, latestDate: daysAgoStr(10) },
      { websiteId: 2, latestDate: daysAgoStr(20) },
    ];
    state.siteDomainRows = [[{ domain: "a.com" }], [{ domain: "b.com" }]];
    state.connectionRows = [{ id: 9 }];
    state.allSiteRows = [{ id: 5, domain: "never.com", createdAt: new Date("2020-01-01") }];
    createAlert
      .mockRejectedValueOnce(new Error("boom"))
      .mockImplementation(async (input: unknown) => ({ id: 2, ...(input as object) }));

    const created = await runStaleDataCheck();
    // Site 1 failed, site 2 alerted, never-ingested alerted.
    expect(created).toBe(2);
    expect(createAlert).toHaveBeenCalledTimes(3);
  });
});
