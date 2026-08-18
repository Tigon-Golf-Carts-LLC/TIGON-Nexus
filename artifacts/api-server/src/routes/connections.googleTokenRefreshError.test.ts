/**
 * Tests verifying that the youtube-channels and merchant-accounts routes
 * correctly handle a GoogleTokenRefreshError:
 *
 *   • The route returns 502 with { reconnect: true }
 *   • flagConnectionRefreshError is called, leaving the connection row
 *     with status="error"
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// ── Hoisted mutable state ─────────────────────────────────────────────────────

const hoisted = vi.hoisted(() => ({
  clerkUserId: "clerk_user_1" as string | null,
  dbUser: { id: 1, role: "admin", email: "admin@example.com" } as { id: number; role: string; email: string } | null,
  // The connection row returned by db.query.connectionsTable.findFirst
  connection: null as Record<string, unknown> | null,
  // Track calls to db.update (used by flagConnectionRefreshError)
  updatedRows: [] as Array<{ status: string; errorMessage: string }>,
  // Controls whether getValidGoogleAccessToken throws
  throwRefreshError: false,
}));

// ── Mock @clerk/express ───────────────────────────────────────────────────────

vi.mock("@clerk/express", () => ({
  getAuth: (_req: unknown) => ({ userId: hoisted.clerkUserId }),
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

// ── Mock @workspace/db ────────────────────────────────────────────────────────

vi.mock("@workspace/db", () => {
  const updateCapture = {
    // We want to inspect what update() was called with.
    lastSet: null as Record<string, unknown> | null,
  };

  const updateChain = {
    set: (values: Record<string, unknown>) => {
      updateCapture.lastSet = values;
      hoisted.updatedRows.push({ status: values.status as string, errorMessage: values.errorMessage as string });
      return {
        where: () => ({ returning: async () => [{ ...hoisted.connection, ...values }] }),
      };
    },
  };

  return {
    db: {
      select: () => ({ from: () => ({ orderBy: async () => [] }) }),
      insert: () => ({ values: () => ({ returning: async () => [] }) }),
      update: () => updateChain,
      delete: () => ({ where: async () => {} }),
      query: {
        connectionsTable: {
          findFirst: async () => hoisted.connection,
        },
        platformCredentialsTable: {
          findFirst: async () => null,
        },
        usersTable: {
          findFirst: async () => hoisted.dbUser,
        },
        appSettingsTable: {
          findFirst: async () => undefined,
        },
      },
    },
    connectionsTable: {},
    platformCredentialsTable: {},
    usersTable: {},
  };
});

// ── Mock drizzle-orm ──────────────────────────────────────────────────────────

vi.mock("drizzle-orm", () => ({
  and: (...args: unknown[]) => ({ op: "and", args }),
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  gte: (col: unknown, val: unknown) => ({ op: "gte", col, val }),
  lte: (col: unknown, val: unknown) => ({ op: "lte", col, val }),
  isNull: (col: unknown) => ({ op: "isNull", col }),
  desc: (col: unknown) => ({ op: "desc", col }),
  count: () => ({ op: "count" }),
  inArray: (col: unknown, vals: unknown[]) => ({ op: "inArray", col, vals }),
}));

// ── Mock crypto helpers ───────────────────────────────────────────────────────

vi.mock("../lib/crypto", () => ({
  encrypt: (s: string) => `enc:${s}`,
  decrypt: (s: string) => s.replace(/^enc:/, ""),
  signPayload: (o: unknown) => JSON.stringify(o),
  verifyPayload: <T>(s: string): T | null => {
    try {
      return JSON.parse(s) as T;
    } catch {
      return null;
    }
  },
  randomUrlToken: () => "test-verifier",
  pkceChallengeS256: () => "test-challenge",
}));

// ── Mock googleAuth — the key mock for these tests ───────────────────────────

vi.mock("../lib/googleAuth", () => {
  class GoogleTokenRefreshError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "GoogleTokenRefreshError";
    }
  }

  return {
    GoogleTokenRefreshError,
    getValidGoogleAccessToken: async (_conn: unknown) => {
      if (hoisted.throwRefreshError) {
        throw new GoogleTokenRefreshError("Google token refresh failed (401)");
      }
      return "fake-access-token";
    },
    flagConnectionRefreshError: async (connectionId: number, errorMessage: string) => {
      hoisted.updatedRows.push({ status: "error", errorMessage });
    },
  };
});

// ── Mock service deps ─────────────────────────────────────────────────────────

vi.mock("../lib/logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("../lib/annotationService", () => ({ logConnectionAnnotation: async () => {} }));

// ── Import the real router AFTER all mocks ────────────────────────────────────

import connectionsRouter from "./connections";

// ── Server lifecycle ──────────────────────────────────────────────────────────

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { log: Record<string, () => void> }).log = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    };
    next();
  });
  app.use(connectionsRouter);
  return app;
}

async function startServer(): Promise<string> {
  await new Promise<void>((resolve) => {
    server = buildApp().listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  hoisted.clerkUserId = "clerk_user_1";
  hoisted.dbUser = { id: 1, role: "admin", email: "admin@example.com" };
  hoisted.throwRefreshError = false;
  hoisted.updatedRows = [];
  hoisted.connection = null;
  baseUrl = await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ── youtube-channels tests ────────────────────────────────────────────────────

describe("GET /connections/:connectionId/youtube-channels — GoogleTokenRefreshError", () => {
  it("returns 502 with reconnect:true when the Google token refresh fails", async () => {
    hoisted.connection = {
      id: 7,
      platform: "youtube",
      accountName: "My YT",
      status: "connected",
      accessTokenEncrypted: "enc:old-token",
      refreshTokenEncrypted: "enc:refresh-token",
      tokenExpiresAt: new Date(Date.now() - 1000), // already expired
      errorMessage: null,
    };
    hoisted.throwRefreshError = true;

    const res = await fetch(`${baseUrl}/connections/7/youtube-channels`);
    expect(res.status).toBe(502);

    const body = (await res.json()) as { error: string; reconnect: boolean };
    expect(body.reconnect).toBe(true);
    expect(body.error).toMatch(/expired or been revoked/i);
  });

  it("records status=error on the connection row when the Google token refresh fails", async () => {
    hoisted.connection = {
      id: 7,
      platform: "youtube",
      accountName: "My YT",
      status: "connected",
      accessTokenEncrypted: "enc:old-token",
      refreshTokenEncrypted: "enc:refresh-token",
      tokenExpiresAt: new Date(Date.now() - 1000),
      errorMessage: null,
    };
    hoisted.throwRefreshError = true;

    await fetch(`${baseUrl}/connections/7/youtube-channels`);

    // flagConnectionRefreshError must have been called with status="error"
    expect(hoisted.updatedRows.length).toBeGreaterThan(0);
    const flagged = hoisted.updatedRows.find((r) => r.status === "error");
    expect(flagged).toBeDefined();
    expect(flagged?.errorMessage).toMatch(/expired or been revoked/i);
  });

  it("returns 404 when the connection does not exist", async () => {
    hoisted.connection = null;

    const res = await fetch(`${baseUrl}/connections/999/youtube-channels`);
    expect(res.status).toBe(404);
  });

  it("returns 400 when the connection is not a youtube connection", async () => {
    hoisted.connection = {
      id: 8,
      platform: "google_analytics",
      accountName: "GA",
      status: "connected",
      accessTokenEncrypted: "enc:token",
      refreshTokenEncrypted: null,
      tokenExpiresAt: null,
      errorMessage: null,
    };

    const res = await fetch(`${baseUrl}/connections/8/youtube-channels`);
    expect(res.status).toBe(400);
  });
});

// ── merchant-accounts tests ───────────────────────────────────────────────────

describe("GET /connections/:connectionId/merchant-accounts — GoogleTokenRefreshError", () => {
  it("returns 502 with reconnect:true when the Google token refresh fails", async () => {
    hoisted.connection = {
      id: 11,
      platform: "merchant_center",
      accountName: "My Merchant",
      status: "connected",
      accessTokenEncrypted: "enc:old-token",
      refreshTokenEncrypted: "enc:refresh-token",
      tokenExpiresAt: new Date(Date.now() - 1000),
      errorMessage: null,
    };
    hoisted.throwRefreshError = true;

    const res = await fetch(`${baseUrl}/connections/11/merchant-accounts`);
    expect(res.status).toBe(502);

    const body = (await res.json()) as { error: string; reconnect: boolean };
    expect(body.reconnect).toBe(true);
    expect(body.error).toMatch(/expired or been revoked/i);
  });

  it("records status=error on the connection row when the Google token refresh fails", async () => {
    hoisted.connection = {
      id: 11,
      platform: "merchant_center",
      accountName: "My Merchant",
      status: "connected",
      accessTokenEncrypted: "enc:old-token",
      refreshTokenEncrypted: "enc:refresh-token",
      tokenExpiresAt: new Date(Date.now() - 1000),
      errorMessage: null,
    };
    hoisted.throwRefreshError = true;

    await fetch(`${baseUrl}/connections/11/merchant-accounts`);

    expect(hoisted.updatedRows.length).toBeGreaterThan(0);
    const flagged = hoisted.updatedRows.find((r) => r.status === "error");
    expect(flagged).toBeDefined();
    expect(flagged?.errorMessage).toMatch(/expired or been revoked/i);
  });

  it("returns 404 when the connection does not exist", async () => {
    hoisted.connection = null;

    const res = await fetch(`${baseUrl}/connections/999/merchant-accounts`);
    expect(res.status).toBe(404);
  });

  it("returns 400 when the connection is not a merchant_center connection", async () => {
    hoisted.connection = {
      id: 12,
      platform: "youtube",
      accountName: "YT",
      status: "connected",
      accessTokenEncrypted: "enc:token",
      refreshTokenEncrypted: null,
      tokenExpiresAt: null,
      errorMessage: null,
    };

    const res = await fetch(`${baseUrl}/connections/12/merchant-accounts`);
    expect(res.status).toBe(400);
  });
});
