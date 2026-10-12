import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { disposablePostgres } from "../test/disposablePostgres";

const clerk = vi.hoisted(() => ({ getAuth: vi.fn(), getUser: vi.fn() }));
vi.mock("@clerk/express", () => ({
  getAuth: clerk.getAuth,
  clerkClient: { users: { getUser: clerk.getUser } },
}));

// No database, Drizzle, write, or audit mocks. Import the real DB only AFTER
// replacing its URL with a private Unix-socket cluster. Never touch app data.
let database: typeof import("@workspace/db");
let cluster: ReturnType<typeof disposablePostgres> | undefined;
let server: ReturnType<express.Express["listen"]> | undefined;
let baseUrl: string;
const errors: unknown[] = [];
const email = "postgres-fixture@tigongolfcarts.com";
const clerkId = "user_postgres_fixture";

beforeAll(async () => {
  cluster = disposablePostgres();
  vi.stubEnv("DATABASE_URL", cluster.url);
  database = await import("@workspace/db");
  // Generate DDL from the real schema, including both UNIQUE constraints.
  // Resolve the migration toolkit from its owning workspace package.
  const require = createRequire(new URL("../../../../lib/db/package.json", import.meta.url));
  const { generateDrizzleJson, generateMigration } = require("drizzle-kit/api");
  const schema = await import("@workspace/db/schema");
  const statements: string[] = await generateMigration(generateDrizzleJson({}), generateDrizzleJson({
    usersTable: schema.usersTable,
    userRoleEnum: schema.userRoleEnum,
    auditLogsTable: schema.auditLogsTable,
  }));
  for (const statement of statements) await database.pool.query(statement);
  const { default: router } = await import("./me");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { log: { error: ({ err }: { err: unknown }) => errors.push(err) } });
    next();
  });
  app.use(router);
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => err ? reject(err) : resolve());
  });
  baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
});

afterAll(async () => {
  try {
    if (server) await new Promise<void>((resolve, reject) => server!.close((err) => err ? reject(err) : resolve()));
  } finally {
    try { if (database) await database.pool.end(); }
    finally { cluster?.stop(); vi.unstubAllEnvs(); }
  }
});

beforeEach(async () => {
  vi.stubEnv("ADMIN_EMAILS", "");
  errors.length = 0;
  clerk.getAuth.mockReturnValue({ userId: clerkId });
  clerk.getUser.mockResolvedValue({
    id: clerkId, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: "verified" } }],
    firstName: "Disposable", lastName: "Fixture", imageUrl: null,
  });
  await database.pool.query("TRUNCATE audit_logs, users RESTART IDENTITY");
  // Exclude different-identity first-admin races: always have an existing admin.
  await database.db.insert(database.usersTable).values({
    email: "sentinel@tigongolfcarts.com", clerkId: "user_sentinel", role: "admin",
  });
});

afterEach(() => { vi.stubEnv("ADMIN_EMAILS", ""); });

async function provision() {
  const response = await fetch(`${baseUrl}/me/provision`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "forged@tigongolfcarts.com", role: "admin" }),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: await response.json() };
}

// Plain SELECT remains available while the initial transactional table lock
// (insert) or SELECT FOR UPDATE (relink) waits. Observe both blocked statements
// in pg_stat_activity before release;
// merely launching Promise.all would not guarantee overlapping stale lookups.
async function concurrentWrites(operation: "insert" | "update") {
  const lock = await database.pool.connect();
  let requests: ReturnType<typeof provision>[] = [];
  try {
    await lock.query("BEGIN");
    await lock.query(operation === "insert"
      ? "LOCK TABLE users IN SHARE MODE"
      : "LOCK TABLE users IN EXCLUSIVE MODE");
    requests = [provision(), provision()];
    const settled = Promise.all(requests);
    const deadline = Date.now() + 10_000;
    while (true) {
      const { rows } = await database.pool.query(
        `SELECT count(*)::int AS count FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND lower(query) LIKE $1`,
        [operation === "insert" ? "lock table %" : "select %for update%"],
      );
      if (rows[0].count === 2) break;
      if (Date.now() > deadline) throw new Error(`Two ${operation} statements did not reach the database lock`);
      await delay(10);
    }
    await lock.query("COMMIT");
    return await settled;
  } finally {
    await lock.query("ROLLBACK");
    lock.release();
    await Promise.allSettled(requests);
  }
}

async function expectAccount(role: string, response: Awaited<ReturnType<typeof provision>>) {
  const users = await database.db.select().from(database.usersTable);
  expect(users).toHaveLength(2);
  expect(users.find((user) => user.clerkId === "user_sentinel")).toMatchObject({
    email: "sentinel@tigongolfcarts.com", role: "admin",
  });
  const target = users.filter((user) => user.email === email || user.clerkId === clerkId);
  expect(target).toHaveLength(1);
  expect(target[0]).toMatchObject({ email, clerkId, role });
  expect(response.body).toEqual({ ...target[0], createdAt: target[0].createdAt.toISOString() });
  return target[0];
}

function postgresError(error: unknown): { code?: string; constraint?: string } {
  const value = error as { code?: string; constraint?: string; cause?: unknown };
  return value.code ? value : value.cause ? postgresError(value.cause) : value;
}

describe("provisioning against isolated PostgreSQL constraints", () => {
  it.each([
    { original: "viewer", allowlisted: false },
    { original: "viewer", allowlisted: true },
    { original: "admin", allowlisted: false },
  ] as const)("rejects an existing-account email collision atomically, role=$original, allowlisted=$allowlisted", async ({ original, allowlisted }) => {
    const occupiedEmail = "occupied@tigongolfcarts.com";
    const recoveredEmail = "recovered@tigongolfcarts.com";
    const [account] = await database.db.insert(database.usersTable).values({
      email, clerkId, role: original, name: "Existing Account",
    }).returning();
    await database.db.insert(database.usersTable).values({
      email: occupiedEmail, clerkId: "user_email_owner", role: "viewer",
      name: "Other Account",
    });
    const snapshot = () => database.db.select().from(database.usersTable).orderBy(database.usersTable.id);
    const before = await snapshot();
    vi.stubEnv("ADMIN_EMAILS", allowlisted ? occupiedEmail.toUpperCase() : "");
    const verifiedProfile = (address: string) => ({
      id: clerkId, primaryEmailAddressId: "primary",
      emailAddresses: [{ id: "primary", emailAddress: address, verification: { status: "verified" } }],
      firstName: "Disposable", lastName: "Fixture", imageUrl: null,
    });
    clerk.getUser.mockResolvedValue(verifiedProfile(occupiedEmail));

    // The Clerk-ID lookup must select this existing account, not relink the
    // email owner's row. Real PostgreSQL must reject email + role together.
    expect(await provision()).toEqual({
      status: 500, body: { error: "Internal server error" },
    });
    expect(errors).toHaveLength(1);
    expect(postgresError(errors[0])).toMatchObject({
      code: "23505", constraint: "users_email_unique",
    });
    expect(await snapshot()).toEqual(before);
    expect(await database.db.select().from(database.auditLogsTable)).toEqual([]);

    // Keep the colliding email allowlisted: the failed promotion must not
    // persist when a later, non-allowlisted verified email successfully syncs.
    clerk.getUser.mockResolvedValue(verifiedProfile(recoveredEmail));
    const retry = await provision();
    expect(retry).toEqual({
      status: 200,
      body: { ...account, email: recoveredEmail, createdAt: account.createdAt.toISOString() },
    });
    expect(await snapshot()).toEqual(before.map((user) =>
      user.id === account.id ? { ...user, email: recoveredEmail } : user,
    ));
    expect(await provision()).toEqual(retry);
    expect(errors).toHaveLength(1);
    expect(await database.db.select().from(database.auditLogsTable)).toEqual([]);
  });

  it.each(["email", "clerkId"] as const)("enforces the actual %s unique constraint independently", async (field) => {
    await database.db.insert(database.usersTable).values({ email, clerkId });
    let caught: unknown;
    try {
      await database.db.insert(database.usersTable).values({
        email: field === "email" ? email : "different@tigongolfcarts.com",
        clerkId: field === "clerkId" ? clerkId : "user_different",
      });
    } catch (error) { caught = error; }
    expect(caught).toBeDefined();
    expect(postgresError(caught)).toMatchObject({
      code: "23505", constraint: field === "email" ? "users_email_unique" : "users_clerk_id_unique",
    });
    const retry = await provision();
    expect(retry.status).toBe(200);
    await expectAccount("viewer", retry);
  });

  it.each([false, true])("recovers after overlapping inserts, allowlisted=%s", async (allowlisted) => {
    vi.stubEnv("ADMIN_EMAILS", allowlisted ? email.toUpperCase() : "");
    const results = await concurrentWrites("insert");
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    expect(errors).toEqual([]);
    const winner = results.find((result) => result.status === 201)!;
    expect(results.find((result) => result.status === 200)?.body).toEqual(winner.body);
    await expectAccount(allowlisted ? "admin" : "viewer", winner);
    const retry = await provision();
    expect(retry).toEqual({ status: 200, body: winner.body });
    await expectAccount(allowlisted ? "admin" : "viewer", retry);
    expect(await provision()).toEqual(retry);
  });

  it.each([
    { original: "viewer", allowlisted: false, expected: "viewer" },
    { original: "viewer", allowlisted: true, expected: "admin" },
    { original: "admin", allowlisted: false, expected: "admin" },
  ] as const)("concurrent relinks preserve $original, allowlisted=$allowlisted", async ({ original, allowlisted, expected }) => {
    vi.stubEnv("ADMIN_EMAILS", allowlisted ? email : "");
    const [before] = await database.db.insert(database.usersTable).values({
      email, clerkId: "user_stale", role: original, name: "Original Profile",
    }).returning();
    const results = await concurrentWrites("update");
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    for (const response of results) {
      const persisted = await expectAccount(expected, response);
      expect(persisted.id).toBe(before.id);
      expect(persisted.createdAt).toEqual(before.createdAt);
      expect(persisted.name).toBe(before.name);
    }
    expect(errors).toEqual([]);
    const audits = await database.db.select().from(database.auditLogsTable)
      .where(eq(database.auditLogsTable.action, "user.clerk_id_relinked"));
    expect(audits).toHaveLength(1);
    for (const audit of audits) expect(audit).toMatchObject({
      actorUserId: before.id, entityId: String(before.id),
      metadata: { previousClerkId: "user_stale", newClerkId: clerkId },
    });
    expect(await provision()).toEqual(results[0]);
    await expectAccount(expected, results[0]);
  });
});
