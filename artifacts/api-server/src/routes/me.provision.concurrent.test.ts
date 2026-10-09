import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { PoolClient } from "@workspace/db";

const state = vi.hoisted(() => ({
  schema: `provision_test_${process.pid}_${Date.now()}`,
}));

vi.mock("@clerk/express", () => ({
  getAuth: (req: express.Request) => ({ userId: req.headers["x-test-user"] }),
  clerkClient: { users: {
    getUser: async (id: string) => ({
      primaryEmailAddressId: "primary",
      emailAddresses: [{
        id: "primary", emailAddress: `${id}@tigongolfcarts.com`,
        verification: { status: "verified" },
      }],
    }),
  } },
}));
vi.mock("../middlewares/requireAuth", () => ({ requireAuth: vi.fn() }));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workspace/db")>();
  const { drizzle } = await import("drizzle-orm/node-postgres");
  // Separate connections, real transactions/locks, and no public-schema fallback.
  const isolated = drizzle({
    connection: {
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${state.schema},pg_catalog`,
      application_name: state.schema,
    },
    schema: { usersTable: actual.usersTable },
  });
  return { ...actual, db: isolated, pool: isolated.$client };
});

import { pool } from "@workspace/db";
import router from "./me";

let server: ReturnType<express.Express["listen"]>;
let baseUrl: string;
let admin: PoolClient;

beforeAll(async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  admin = await actual.pool.connect();
  await admin.query(`CREATE SCHEMA "${state.schema}";
    CREATE TABLE "${state.schema}".users (
      id serial PRIMARY KEY,
      clerk_id text NOT NULL UNIQUE,
      email text NOT NULL UNIQUE,
      name text,
      avatar_url text,
      role text NOT NULL DEFAULT 'viewer',
      created_at timestamp NOT NULL DEFAULT now()
    )`);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { log: { error: () => void } }).log = { error: () => {} };
    next();
  });
  app.use(router);
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => err ? reject(err) : resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  vi.stubEnv("ADMIN_EMAILS", "");
  await pool.query("TRUNCATE users RESTART IDENTITY");
});

afterEach(() => vi.unstubAllEnvs());

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
  await pool.end();
  if (admin) {
    await admin.query(`DROP SCHEMA "${state.schema}" CASCADE`);
    admin.release();
  }
});

async function provision(id: string) {
  const response = await fetch(`${baseUrl}/me/provision`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": id },
    body: "{}",
  });
  return { status: response.status, body: await response.json() as { role?: string } };
}

async function simultaneousSignIns(ids: string[]) {
  const blocker = await pool.connect();
  let requests: ReturnType<typeof provision>[] = [];
  try {
    await blocker.query("BEGIN");
    // Allow empty-table reads but block both the fixed bootstrap lock and
    // unprotected inserts. The old implementation reads empty twice and then
    // queues two admin inserts; the fixed implementation queues before reading.
    await blocker.query("LOCK TABLE users IN SHARE MODE");
    requests = ids.map(provision);
    await vi.waitFor(async () => {
      const waiting = await pool.query(`SELECT count(*)::int AS count
        FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE l.relation = 'users'::regclass AND NOT l.granted
          AND a.application_name = $1`, [state.schema]);
      expect(waiting.rows[0].count).toBe(ids.length);
    }, { timeout: 5000, interval: 20 });
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    // Drain requests even if the wait assertion fails, before fixture cleanup.
    await Promise.allSettled(requests);
  }
  return Promise.all(requests);
}

describe("bootstrap admin concurrency (real PostgreSQL)", () => {
  it("grants only one non-allowlisted user admin when first sign-ins overlap", async () => {
    const results = await simultaneousSignIns(["first", "second"]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    expect(results.map((result) => result.body.role).sort()).toEqual(["admin", "viewer"]);
    const stored = await pool.query("SELECT role FROM users ORDER BY role");
    expect(stored.rows).toEqual([{ role: "admin" }, { role: "viewer" }]);
  });

  it("still grants every allowlisted user admin during simultaneous first sign-ins", async () => {
    vi.stubEnv("ADMIN_EMAILS", " FIRST@TIGONGOLFCARTS.COM, second@tigongolfcarts.com ");
    const results = await simultaneousSignIns(["first", "second"]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    expect(results.map((result) => result.body.role)).toEqual(["admin", "admin"]);
    const later = await provision("later");
    expect(later.status).toBe(201);
    expect(later.body.role).toBe("viewer");
  });
});
