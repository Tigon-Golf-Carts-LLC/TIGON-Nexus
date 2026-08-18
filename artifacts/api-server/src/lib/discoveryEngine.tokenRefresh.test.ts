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
      // Call order per test:
      //   0 = syncJob insert (via insert, not select — but index still advances for selects)
      //   selects: connections, websites, discoveries
      const idx = hoisted.selectCallIdx++;
      const rows = idx === 0 ? hoisted.connections : [];
      return makeSelect(rows);
    },
    insert: (_table: unknown) => ({
      values: (_vals: unknown) => ({
        returning: () =>
          Promise.resolve([
            { id: 42, source: "auto_discovery", status: "running" },
          ]),
        onConflictDoNothing: () => ({
          returning: () => Promise.resolve([]),
        }),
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
          void captured;
          return Promise.resolve();
        },
      };
      return builder;
    },
  };

  return {
    db,
    connectionsTable: { platform: "platform", id: "id" },
    websitesTable: { id: "id", domain: "domain" },
    discoveriesTable: { domain: "domain", status: "status" },
    syncJobsTable: {
      id: "id",
      source: "source",
      status: "status",
      startedAt: "startedAt",
    },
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

vi.mock("./annotationService", () => ({
  logDiscoveryAnnotation: vi.fn(async () => {}),
}));

// ── Imports (after mocks) ─────────────────────────────────────────────────────

import { runDiscovery } from "./discoveryEngine";

// ── Helpers ───────────────────────────────────────────────────────────────────

function fakeGoogleConnection(id: number): Record<string, unknown> {
  return {
    id,
    platform: "google_search_console",
    accountName: "Test Account",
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

describe("runDiscovery — GoogleTokenRefreshError handling", () => {
  beforeEach(() => {
    hoisted.connections = [];
    hoisted.selectCallIdx = 0;
    hoisted.getValidGoogleAccessToken.mockReset();
    hoisted.flagConnectionRefreshError.mockClear();
  });

  it("calls flagConnectionRefreshError and counts the failure when the token refresh fails", async () => {
    hoisted.connections = [fakeGoogleConnection(1)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new hoisted.GoogleTokenRefreshError("token_revoked"),
    );

    const result = await runDiscovery();

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      1,
      expect.stringContaining("expired or was revoked"),
    );
    // Message should prompt the user to reconnect
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      1,
      expect.stringContaining("Reconnect"),
    );
    expect(result.discovered).toBe(0);
  });

  it("does NOT call flagConnectionRefreshError for generic errors", async () => {
    hoisted.connections = [fakeGoogleConnection(2)];
    hoisted.getValidGoogleAccessToken.mockRejectedValueOnce(
      new Error("network timeout"),
    );

    await runDiscovery();

    expect(hoisted.flagConnectionRefreshError).not.toHaveBeenCalled();
  });

  it("flags only the connection whose token expired when multiple connections are present", async () => {
    hoisted.connections = [fakeGoogleConnection(10), fakeGoogleConnection(11)];
    // Stub fetch for the healthy connection's GSC API call
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ siteEntry: [] }),
      })),
    );
    hoisted.getValidGoogleAccessToken
      .mockRejectedValueOnce(new hoisted.GoogleTokenRefreshError("expired")) // conn 10
      .mockResolvedValueOnce("valid-token"); // conn 11 succeeds

    const result = await runDiscovery();

    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledTimes(1);
    expect(hoisted.flagConnectionRefreshError).toHaveBeenCalledWith(
      10,
      expect.stringContaining("expired or was revoked"),
    );
    // The healthy connection is not flagged
    expect(hoisted.flagConnectionRefreshError).not.toHaveBeenCalledWith(
      11,
      expect.any(String),
    );
    // One scan succeeded (conn 11), one failed (conn 10)
    expect(result.discovered).toBe(0);
  });
});
