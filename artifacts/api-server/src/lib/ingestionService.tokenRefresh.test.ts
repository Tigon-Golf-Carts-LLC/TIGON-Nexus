import { describe, it, expect, beforeEach, vi } from "vitest";

// ── Hoisted shared state ──────────────────────────────────────────────────────
// vi.hoisted runs before vi.mock, so anything defined here is available inside
// mock factories AND in test bodies — including the error class itself, which
// ensures `err instanceof GoogleTokenRefreshError` works in both the
// production code and the test assertions.

const hoisted = vi.hoisted(() => {
  class GoogleTokenRefreshError extends Error {
    constructor(msg: string) {
      super(msg);
      this.name = "GoogleTokenRefreshError";
    }
  }

  return {
    GoogleTokenRefreshError,
    /** Connections returned by the first db.select() per test. */
    connections: [] as Record<string, unknown>[],
    /** Tracks how many db.select() calls have been made within a test. */
    selectCallIdx: 0,
    /** Controls what getValidGoogleAccessToken returns / throws. */
    getValidGoogleAccessToken: vi.fn<() => Promise<string>>(),
    /** Spy on flagConnectionRefreshError. */
    flagConnectionRefreshError: vi.fn(async (_id: number, _msg: string) => {}),
  };
});

// ── Module mocks ──────────────────────────────────────────────────────────────

vi.mock("drizzle-orm", () => ({
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  inArray: () => ({ op: "inArray" }),
  desc: (col: unknown) => ({ op: "desc", col }),
  gte: () => ({ op: "gte" }),
  lte: () => ({ op: "lte" }),
  isNull: (col: unknown) => ({ op: "isNull", col }),
  isNotNull: (col: unknown) => ({ op: "isNotNull", col }),
  count: () => ({ op: "count" }),
}));

vi.mock("@workspace/db", () => {
  const makeSelect = (rows: Record<string, unknown>[]) => {
    const promise = Promise.resolve(rows);
    const builder: Record<string, unknown> = {
      from: () => builder,
      where: () => builder,
      orderBy: () => builder,
      limit: (n: number) => Promise.resolve(rows.slice(0, n)),
      then: (
        onFulfilled?: ((v: unknown[]) => unknown) | null,
        onRejected?: ((e: unknown) => unknown) | null,
      ) => promise.then(onFulfilled, onRejected),
      catch: (fn: (e: unknown) => unknown) => promise.catch(fn),
      finally: (fn: () => void) => promise.finally(fn),
    };
    return builder;
  };

  const db = {
    select: () => {
      // First call per test = connections list; rest = [] (websites, etc.)
      const rows = hoisted.selectCallIdx++ === 0 ? hoisted.connections : [];
      return makeSelect(rows);
    },
    insert: (_table: unknown) => ({
      values: (_vals: unknown) => ({
        returning: () =>
          Promise.resolve([
            { id: 99, source: "google_search_console", status: "running" },
          ]),
      }),
    }),
    update: (_table: unknown) => {
      let captured: Record<string, unknown> = {};
      const builder = {
        set(vals: Record<string, unknown>) {
          captured = vals;
          return builder;
        },
        where(_cond: unknown) {
          void captured; // consumed
          return Promise.resolve();
        },
      };
      return builder;
    },
    query: {
      platformCredentialsTable: { findFirst: vi.fn(async () => null) },
    },
  };

  return {
    db,
    connectionsTable: { platform: "platform", id: "id" },
    websitesTable: { id: "id", domain: "domain" },
    websiteDailyMetricsTable: {},
    websiteTopQueriesTable: {},
    websiteBreakdownsTable: {},
    syncJobsTable: {
      id: "id",
      source: "source",
      status: "status",
      startedAt: "startedAt",
    },
    platformCredentialsTable: { platform: "platform" },
  };
});

// The mock exports the SAME GoogleTokenRefreshError class that is stored in
// `hoisted`. The production code imports this class and uses it for instanceof
// checks; the test throws instances of the exact same constructor.
vi.mock("./googleAuth", () => ({
  GoogleTokenRefreshError: hoisted.GoogleTokenRefreshError,
  getValidGoogleAccessToken: (_connection: unknown) =>
    hoisted.getValidGoogleAccessToken(),
  flagConnectionRefreshError: (id: unknown, msg: unknown) =>
    hoisted.flagConnectionRefreshError(id as number, msg as string),
}));

vi.mock("./crypto", () => ({
  decrypt: (v: unknown) => String(v),
  encrypt: (v: unknown) => String(v),
}));

vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("./searchSurfaceService", () => ({
  syncSurfacesForSite: vi.fn(async () => {}),
}));

vi.mock("./ingestionWatchdog", () => ({
  alertZeroWorkRun: vi.fn(async () => {}),
}));

// ── Imports (after mocks) ─────────────────────────────────────────────────────

import { runGscIngestion, runGa4Ingestion } from "./ingestionService";

// ── Helpers ───────────────────────────────────────────────────────────────────

function fakeConnection(id: number): Record<string, unknown> {
  return {
    id,
    platform: "google",
    accessTokenEncrypted: "enc-token",
    refreshTokenEncrypted: "enc-refresh",
    tokenExpiresAt: null,
    status: "connected",
    errorMessage: null,
    lastSynced: null,
    updatedAt: new Date(),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

/**
 * Stub fetch to return an empty-list response for the Google API calls
 * (listSites, listGa4Properties) that the healthy connection path makes.
 * Without this the test environment has no network and those calls throw,
 * causing the healthy connection to be counted as `failed` too.
 */
function stubFetchEmpty() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ siteEntry: [], accountSummaries: [] }),
    })),
  );
}

describe("runGscIngestion — GoogleTokenRefreshError handling", () => {
  beforeEach(() => {
    hoisted.connections = [];
    hoisted.selectCallIdx = 0;
    hoisted.getValidGoogleAccessToken.mockReset();
    hoisted.flagConnectionRefreshError.mockClear();
    stubFetchEmpty();
  });

  it("calls flagConnectionRefreshError and counts the failure when the token refresh fails", async () => {
    hoisted.connections = [fakeConnection(1)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new hoisted.GoogleTokenRefreshError("token_revoked"),
    );

    const result = await runGscIngestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      1,
      expect.stringContaining("expired or was revoked"),
    );
    expect(result.failed).toBe(1);
    expect(result.sitesSynced).toBe(0);
  });

  it("does NOT call flagConnectionRefreshError for generic network errors", async () => {
    hoisted.connections = [fakeConnection(2)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new Error("network timeout"),
    );

    await runGscIngestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).not.toHaveBeenCalled();
  });

  it("flags only the connection whose token expired when multiple connections are present", async () => {
    hoisted.connections = [fakeConnection(10), fakeConnection(11)];
    hoisted.getValidGoogleAccessToken
      .mockRejectedValueOnce(new hoisted.GoogleTokenRefreshError("expired")) // conn 10
      .mockResolvedValueOnce("valid-token"); // conn 11 — succeeds; no sites match, 0 synced

    const result = await runGscIngestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      10,
      expect.stringContaining("Reconnect"),
    );
    expect(result.failed).toBe(1);
    expect(result.connectionsScanned).toBe(1);
  });
});

describe("runGa4Ingestion — GoogleTokenRefreshError handling", () => {
  beforeEach(() => {
    hoisted.connections = [];
    hoisted.selectCallIdx = 0;
    hoisted.getValidGoogleAccessToken.mockReset();
    hoisted.flagConnectionRefreshError.mockClear();
    stubFetchEmpty();
  });

  it("calls flagConnectionRefreshError and counts the failure when the token refresh fails", async () => {
    hoisted.connections = [fakeConnection(5)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new hoisted.GoogleTokenRefreshError("token_revoked"),
    );

    const result = await runGa4Ingestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      5,
      expect.stringContaining("expired or was revoked"),
    );
    expect(result.failed).toBe(1);
    expect(result.sitesSynced).toBe(0);
  });

  it("does NOT call flagConnectionRefreshError for generic network errors", async () => {
    hoisted.connections = [fakeConnection(6)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new Error("DNS failure"),
    );

    await runGa4Ingestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).not.toHaveBeenCalled();
  });

  it("flags only the connection that threw the token error when several are present", async () => {
    hoisted.connections = [fakeConnection(20), fakeConnection(21)];
    hoisted.getValidGoogleAccessToken
      .mockRejectedValueOnce(new hoisted.GoogleTokenRefreshError("revoked")) // conn 20
      .mockResolvedValueOnce("good-token"); // conn 21

    const result = await runGa4Ingestion({ jobId: 99 });

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      20,
      expect.any(String),
    );
    expect(result.failed).toBe(1);
  });
});
