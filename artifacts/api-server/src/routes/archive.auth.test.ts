import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// ── Access-control tests for GET /backups/integrity-history/export ─────────────
//
// These tests do NOT stub requireAuth / requireAdmin — they exercise the real
// middleware to confirm the middleware chain is correctly ordered and that the
// export endpoint rejects unauthenticated and non-admin callers.

// ── Hoisted mutable state (evaluated before all vi.mock factories) ────────────

const hoisted = vi.hoisted(() => ({
  clerkUserId: null as string | null,
  dbUser: null as { id: number; role: string; email: string } | null,
}));

// ── Mock @clerk/express — controls whether a session looks authenticated ──────

vi.mock("@clerk/express", () => ({
  getAuth: (_req: unknown) => ({ userId: hoisted.clerkUserId }),
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

// ── Mock @workspace/db — controls what user record is returned ────────────────

vi.mock("@workspace/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => [] }) }),
    insert: () => ({ values: () => ({ returning: async () => [] }) }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
    delete: () => ({ where: async () => {} }),
    query: {
      usersTable: {
        findFirst: async () => hoisted.dbUser,
      },
      appSettingsTable: { findFirst: async () => undefined },
      backupRunsTable: { findFirst: async () => undefined },
    },
  },
  usersTable: {},
  integrityCheckRunsTable: {},
  backupRunsTable: {},
  appSettingsTable: {},
}));

// ── Stub drizzle-orm (imported transitively) ──────────────────────────────────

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

// ── Stub service deps to prevent real I/O ────────────────────────────────────

vi.mock("../lib/logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("../lib/alertService", () => ({ createAlert: async () => undefined }));

// ── Import the real router AFTER all mocks are registered ────────────────────
// requireAuth and requireAdmin are NOT mocked — the real middleware runs.

import archiveRouter from "./archive";

// ── Server lifecycle ──────────────────────────────────────────────────────────

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

async function startServer(): Promise<string> {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: Record<string, () => void> }).log = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    };
    next();
  });
  app.use(archiveRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  hoisted.clerkUserId = null;
  hoisted.dbUser = null;
  baseUrl = await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ── Auth-enforcement tests ────────────────────────────────────────────────────

describe("GET /backups/integrity-history/export — access control", () => {
  it("returns 401 when the request carries no session (unauthenticated)", async () => {
    // clerkUserId is null — getAuth returns no userId
    hoisted.clerkUserId = null;
    hoisted.dbUser = null;

    const res = await fetch(`${baseUrl}/backups/integrity-history/export`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Unauthorized/i);
  });

  it("returns 403 when the session is valid but the user is not found in the database", async () => {
    // Clerk says the user exists, but they have no row in our users table
    hoisted.clerkUserId = "clerk_unknown";
    hoisted.dbUser = null;

    const res = await fetch(`${baseUrl}/backups/integrity-history/export`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Access denied/i);
  });

  it("returns 403 when the authenticated user has role 'viewer' (non-admin)", async () => {
    hoisted.clerkUserId = "clerk_viewer";
    hoisted.dbUser = { id: 42, role: "viewer", email: "viewer@example.com" };

    const res = await fetch(`${baseUrl}/backups/integrity-history/export`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Admin access required/i);
  });

  it("returns 403 when the authenticated user has role 'analyst' (non-admin)", async () => {
    hoisted.clerkUserId = "clerk_analyst";
    hoisted.dbUser = { id: 43, role: "analyst", email: "analyst@example.com" };

    const res = await fetch(`${baseUrl}/backups/integrity-history/export`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Admin access required/i);
  });

  it("returns 200 with CSV content-type when the authenticated user is an admin", async () => {
    hoisted.clerkUserId = "clerk_admin";
    hoisted.dbUser = { id: 1, role: "admin", email: "admin@example.com" };

    const res = await fetch(`${baseUrl}/backups/integrity-history/export`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
  });
});
