import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

type UserRow = {
  id: number;
  clerkId: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: "viewer" | "admin";
  createdAt: Date;
};
type Predicate = { column: keyof UserRow; value: unknown };
type Email = { id: string; emailAddress: string; verification?: { status: string } };

const mocks = vi.hoisted(() => ({
  rows: [] as UserRow[],
  getAuth: vi.fn(),
  getUser: vi.fn(),
  findFirst: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  updateWhere: vi.fn(),
  insertReturning: vi.fn(),
  updateReturning: vi.fn(),
  audit: vi.fn(),
  auditRows: [] as Record<string, unknown>[],
  transaction: vi.fn(),
  commit: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("@clerk/express", () => ({
  getAuth: mocks.getAuth,
  clerkClient: { users: { getUser: mocks.getUser } },
}));
vi.mock("@workspace/db", () => ({
  db: {
    query: { usersTable: { findFirst: mocks.findFirst } },
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  usersTable: { id: "id", clerkId: "clerkId", email: "email" },
  auditLogsTable: { name: "audit_logs" },
}));
vi.mock("drizzle-orm", async (importOriginal) => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (column: keyof UserRow, value: unknown) => ({ column, value }),
}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: mocks.audit }));
// POST provisions users before they have a DB row; it deliberately does not
// use requireAuth. Keep the unrelated GET /me middleware out of this suite.
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: () => { throw new Error("Provision must not require an existing DB user"); },
}));

import router from "./me";

const clerkId = "user_verified";
const email = "viewer@tigongolfcarts.com";
const adminEmail = "operator@tigongolfcarts.com";
const forgedBody = { email: adminEmail, clerkId: "user_forged", userId: "user_forged", role: "admin" };
const createdAt = new Date("2026-01-02T00:00:00.000Z");

function row(overrides: Partial<UserRow> = {}): UserRow {
  return { id: 10, clerkId, email, role: "viewer", name: "Existing Viewer", avatarUrl: null, createdAt, ...overrides };
}

function identity(address = email, status: string | null = "verified", secondary: Email[] = []) {
  mocks.getUser.mockResolvedValue({
    id: clerkId,
    primaryEmailAddressId: "primary",
    // Put secondary first so accidentally picking emailAddresses[0] fails.
    emailAddresses: [...secondary, {
      id: "primary", emailAddress: address,
      verification: status === null ? undefined : { status },
    }],
    firstName: "Clerk",
    lastName: "Viewer",
    imageUrl: "https://example.test/avatar.png",
  });
}

let server: ReturnType<express.Express["listen"]>;
let baseUrl: string;

beforeAll(async () => {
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

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_EMAILS", "");
  // Nonempty DB prevents the intentional first-user admin fallback.
  mocks.rows = [row({ id: 1, clerkId: "user_other", email: "other@tigongolfcarts.com", role: "admin" })];
  mocks.getAuth.mockReturnValue({ userId: clerkId });
  identity();
  mocks.findFirst.mockImplementation(async ({ where }: { where: Predicate }) =>
    mocks.rows.find((user) => user[where.column] === where.value));
  mocks.select.mockImplementation(() => ({
    from: () => ({ limit: async (count: number) => mocks.rows.slice(0, count) }),
  }));
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.values.mockImplementation((values: Omit<UserRow, "id" | "createdAt">) => ({
    returning: async () => {
      await mocks.insertReturning();
      // Model the real unique constraints at commit time, not lookup time.
      // No await between checking and writing: concurrent inserts cannot both win.
      const conflict = mocks.rows.find((user) =>
        user.clerkId === values.clerkId || user.email === values.email);
      if (conflict) {
        throw Object.assign(new Error("Duplicate user: private DB details"), { code: "23505" });
      }
      const inserted = row({ ...values, id: 20 });
      mocks.rows.push(inserted);
      return [inserted];
    },
  }));
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
  mocks.set.mockImplementation((values: Partial<UserRow>) => ({
    where: (where: Predicate) => {
      mocks.updateWhere(where);
      return {
        returning: async () => {
          await mocks.updateReturning();
          const index = mocks.rows.findIndex((user) => user[where.column] === where.value);
          if (index < 0) throw new Error("Update targeted no user");
          mocks.rows[index] = { ...mocks.rows[index], ...values };
          return [mocks.rows[index]];
        },
      };
    },
  }));
  mocks.audit.mockResolvedValue(undefined);
  mocks.auditRows = [];
  mocks.transaction.mockImplementation(async (callback, options) => {
    // Bootstrap locking is exercised with real PostgreSQL in the concurrent
    // suite. Keep these forced unique-conflict interleavings independent of it.
    if (options?.isolationLevel === "read committed") {
      return callback({
        execute: mocks.execute, select: mocks.select, insert: mocks.insert,
      });
    }
    const before = structuredClone(mocks.rows);
    const auditsBefore = structuredClone(mocks.auditRows);
    try {
      const result = await callback({
        select: () => ({
          from: () => ({
            where: (where: Predicate) => ({
              for: async (mode: string) => {
                expect(mode).toBe("update");
                return mocks.rows.filter((user) => user[where.column] === where.value);
              },
            }),
          }),
        }),
        update: mocks.update,
        insert: (table: { name: string }) => {
          expect(table.name).toBe("audit_logs");
          return { values: async (entry: Record<string, unknown>) => {
            await mocks.audit(entry);
            mocks.auditRows.push(entry);
          } };
        },
      });
      await mocks.commit();
      return result;
    } catch (error) {
      mocks.rows = before;
      mocks.auditRows = auditsBefore;
      throw error;
    }
  });
});

afterEach(() => vi.unstubAllEnvs());

async function provision(body: object = {}) {
  const response = await fetch(`${baseUrl}/me/provision`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

// Preserve the profile-validation coverage merged alongside the identity tests.
describe("POST /me/provision profile validation", () => {
  it.each([
    undefined, [], ["name"], { name: 42 }, { name: null }, { name: {} },
    { name: [] }, { avatarUrl: false }, { avatarUrl: null }, { avatarUrl: {} },
    { avatarUrl: [] },
  ])("rejects an invalid or missing profile: %j", async (body) => {
    const response = await fetch(`${baseUrl}/me/provision`, {
      method: "POST",
      ...(body === undefined ? {} : {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Expected a profile object with optional string fields: name and avatarUrl.",
    });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expectNoDatabaseAccess();
  });

  it.each(['{"name":', "null", '"profile"', "42", "true"])(
    "rejects malformed JSON or a primitive JSON body: %s", async (body) => {
      const response = await fetch(`${baseUrl}/me/provision`, {
        method: "POST", headers: { "content-type": "application/json" }, body,
      });
      expect(response.status).toBe(400);
      expect(mocks.getUser).not.toHaveBeenCalled();
      expectNoDatabaseAccess();
    },
  );

  it("accepts omitted fields and falls back to Clerk profile values", async () => {
    const result = await provision({});
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      name: "Clerk Viewer", avatarUrl: "https://example.test/avatar.png",
    });
  });

  it("accepts string profile fields but ignores forged identity and role", async () => {
    vi.stubEnv("ADMIN_EMAILS", adminEmail);
    const result = await provision({
      ...forgedBody, name: "Display Name", avatarUrl: "https://example.test/profile.png",
    });
    expect(result.status).toBe(201);
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith(clerkId);
    expect(mocks.values).toHaveBeenCalledExactlyOnceWith({
      clerkId, email, role: "viewer",
      name: "Display Name", avatarUrl: "https://example.test/profile.png",
    });
  });

  it("requires authentication even when the body is missing", async () => {
    mocks.getAuth.mockReturnValue({ userId: null });
    const response = await fetch(`${baseUrl}/me/provision`, { method: "POST" });
    expect(response.status).toBe(401);
    expect(mocks.getUser).not.toHaveBeenCalled();
    expectNoDatabaseAccess();
  });
});

function expectNoDatabaseAccess() {
  expect(mocks.transaction).not.toHaveBeenCalled();
  expect(mocks.findFirst).not.toHaveBeenCalled();
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
}

describe("POST /me/provision — trusted identity", () => {
  it("rejects an unauthenticated caller even with forged identity fields", async () => {
    mocks.getAuth.mockReturnValue({ userId: null });
    expect(await provision(forgedBody)).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expectNoDatabaseAccess();
  });

  it("creates a viewer from Clerk, ignoring forged email, user ID and role", async () => {
    vi.stubEnv("ADMIN_EMAILS", adminEmail);
    identity("VIEWER@TIGONGOLFCARTS.COM", "verified", [
      { id: "secondary", emailAddress: adminEmail, verification: { status: "verified" } },
    ]);
    const result = await provision(forgedBody);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ clerkId, email, role: "viewer", name: "Clerk Viewer" });
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith(clerkId);
    expect(mocks.findFirst.mock.calls).toEqual([
      [{ where: { column: "clerkId", value: clerkId } }],
      [{ where: { column: "email", value: email } }],
    ]);
    expect(mocks.values).toHaveBeenCalledExactlyOnceWith({
      clerkId, email, role: "viewer", name: "Clerk Viewer", avatarUrl: "https://example.test/avatar.png",
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each(["absent", "unmatched", "empty"])("rejects a %s primary email rather than using body or secondary email", async (kind) => {
    mocks.getUser.mockResolvedValue({
      primaryEmailAddressId: kind === "unmatched" ? "missing" : "primary",
      emailAddresses: kind === "absent" ? [] : [
        { id: "secondary", emailAddress: adminEmail, verification: { status: "verified" } },
        { id: "primary", emailAddress: kind === "empty" ? "" : email, verification: { status: "verified" } },
      ],
    });
    expect(await provision(forgedBody)).toEqual({ status: 400, body: { error: "Email is required" } });
    expectNoDatabaseAccess();
  });

  it.each(["existing", "relink"].flatMap((branch) =>
    ["unverified", "failed", "missing"].map((status) => ({ branch, status })),
  ))("denies $status verification before $branch lookup or allowlist promotion", async ({ branch, status }) => {
    vi.stubEnv("ADMIN_EMAILS", adminEmail);
    mocks.rows.push(row({ clerkId: branch === "existing" ? clerkId : "old_identity", email: adminEmail }));
    identity(adminEmail, status === "missing" ? null : status, [
      { id: "secondary", emailAddress: email, verification: { status: "verified" } },
    ]);
    const before = structuredClone(mocks.rows);
    expect(await provision(forgedBody)).toEqual({
      status: 403, body: { error: "Please verify your email address before signing in." },
    });
    expectNoDatabaseAccess();
    expect(mocks.rows).toEqual(before);
  });

  it.each(["outsider@example.com", "viewer@tigongolfcarts.com.evil.test", "viewer@sub.tigongolfcarts.com"])(
    "denies verified non-corporate address %s even if allowlisted", async (address) => {
      vi.stubEnv("ADMIN_EMAILS", `${address},${adminEmail}`);
      identity(address);
      expect(await provision(forgedBody)).toEqual({
        status: 403, body: { error: "Access restricted to Tigon Golf Carts team members." },
      });
      expectNoDatabaseAccess();
    },
  );

  it("fails closed when Clerk lookup fails", async () => {
    mocks.getUser.mockRejectedValue(new Error("Clerk unavailable"));
    expect(await provision(forgedBody)).toEqual({ status: 500, body: { error: "Internal server error" } });
    expectNoDatabaseAccess();
  });
});

describe("POST /me/provision — existing Clerk-linked account", () => {
  it("keeps a viewer unchanged despite forged allowlisted email and admin role", async () => {
    vi.stubEnv("ADMIN_EMAILS", adminEmail);
    mocks.rows.push(row());
    const result = await provision(forgedBody);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ id: 10, email, clerkId, role: "viewer" });
    expect(mocks.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("syncs a stale allowlisted DB email without granting admin", async () => {
    vi.stubEnv("ADMIN_EMAILS", adminEmail);
    mocks.rows.push(row({ email: adminEmail }));
    const result = await provision(forgedBody);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ email, role: "viewer" });
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ email });
    expect(mocks.updateWhere).toHaveBeenCalledExactlyOnceWith({ column: "id", value: 10 });
    expect(mocks.rows.find((user) => user.id === 10)).toMatchObject({ email, role: "viewer" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("upgrades using the current verified Clerk email and normalizes ADMIN_EMAILS", async () => {
    vi.stubEnv("ADMIN_EMAILS", ` , unused@example.test,  ${adminEmail.toUpperCase()} , `);
    mocks.rows.push(row());
    identity(adminEmail.toUpperCase());
    const result = await provision({ email, role: "viewer" });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ email: adminEmail, role: "admin" });
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ email: adminEmail, role: "admin" });
    expect(mocks.updateWhere).toHaveBeenCalledExactlyOnceWith({ column: "id", value: 10 });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("never downgrades an existing admin removed from the allowlist, even during email sync", async () => {
    mocks.rows.push(row({ role: "admin", email: "old@tigongolfcarts.com" }));
    const result = await provision({ role: "viewer" });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ email, role: "admin" });
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ email });
  });
});

describe("POST /me/provision — verified email relink", () => {
  it.each([
    { original: "viewer", allowlisted: false, expected: "viewer" },
    { original: "viewer", allowlisted: true, expected: "admin" },
    { original: "admin", allowlisted: false, expected: "admin" },
  ] as const)("relinks $original with allowlisted=$allowlisted as $expected and records the identity change", async ({ original, allowlisted, expected }) => {
    vi.stubEnv("ADMIN_EMAILS", allowlisted ? ` , ${email.toUpperCase()} , ` : adminEmail);
    mocks.rows.push(row({ clerkId: "old_clerk_identity", role: original }));
    // A forged body address must not claim this separate account.
    mocks.rows.push(row({ id: 11, clerkId: "user_operator", email: adminEmail, role: "admin" }));
    const result = await provision(forgedBody);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ id: 10, clerkId, email, role: expected, createdAt: createdAt.toISOString() });
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith({
      clerkId, ...(allowlisted ? { role: "admin" } : {}),
    });
    expect(mocks.updateWhere).toHaveBeenCalledExactlyOnceWith({ column: "id", value: 10 });
    expect(mocks.rows.find((user) => user.id === 11)).toMatchObject({ clerkId: "user_operator", email: adminEmail });
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith({
      actorUserId: 10, actorEmail: email, action: "user.clerk_id_relinked",
      entityType: "user", entityId: "10",
      summary: `Re-linked account for ${email} to a new sign-in identity (previous id was stale).`,
      metadata: { previousClerkId: "old_clerk_identity", newClerkId: clerkId },
    });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
  });
});

describe("POST /me/provision — initial roles", () => {
  it("creates an allowlisted admin even when another user already exists", async () => {
    vi.stubEnv("ADMIN_EMAILS", ` , ${email.toUpperCase()} , `);
    const result = await provision({ role: "viewer" });
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ email, clerkId, role: "admin" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ role: "admin" }));
  });

  it("retains the first-user admin fallback only for an empty database", async () => {
    mocks.rows = [];
    const result = await provision();
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ email, role: "admin" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ role: "admin" }));
  });

  it("does not treat an allowlist substring as an exact match", async () => {
    vi.stubEnv("ADMIN_EMAILS", `prefix-${email},${email}.evil.test`);
    const result = await provision(forgedBody);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ email, role: "viewer" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ email, role: "viewer" }));
  });
});

function expectPersistedUser(result: Awaited<ReturnType<typeof provision>>, id: number) {
    const persisted = mocks.rows.find((user) => user.id === id)!;
    expect(persisted).toBeDefined();
    expect(result.body).toEqual({ ...persisted, createdAt: persisted.createdAt.toISOString() });
    expect(mocks.rows.filter((user) => user.clerkId === clerkId)).toHaveLength(1);
    expect(mocks.rows.filter((user) => user.email === persisted.email)).toHaveLength(1);
}

// Explicit write gates prove both HTTP requests have completed their lookups
// against the pre-write state. No sleeps or assumptions about fetch ordering.
function overlappingWrites() {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const arrived = deferred();
  const gates = [deferred(), deferred()];
  let count = 0;
  return {
    arrived: arrived.promise,
    wait: () => {
      const gate = gates[count++];
      if (!gate) throw new Error("Unexpected extra concurrent write");
      if (count === 2) arrived.resolve();
      return gate.promise;
    },
    release: (index: number) => gates[index].resolve(),
    releaseAll: () => gates.forEach((gate) => gate.resolve()),
  };
}

describe("POST /me/provision — overlapping requests", () => {
  it.each(["viewer", "allowlisted admin", "first-user admin"])(
    "persists one %s and returns it immediately to the unique-conflict loser",
    async (kind) => {
      if (kind === "first-user admin") mocks.rows = [];
      if (kind === "allowlisted admin") vi.stubEnv("ADMIN_EMAILS", email);
      const before = structuredClone(mocks.rows);
      const writes = overlappingWrites();
      mocks.insertReturning.mockImplementation(writes.wait);
      const requests = [provision(forgedBody), provision(forgedBody)];
      try {
        await writes.arrived;
        expect(mocks.rows).toEqual(before);
        expect(mocks.findFirst.mock.calls).toHaveLength(4);
        for (const column of ["clerkId", "email"]) {
          expect(mocks.findFirst.mock.calls.filter(([query]) => query.where.column === column)).toHaveLength(2);
        }
        expect(mocks.values).toHaveBeenCalledTimes(2);

        writes.release(0);
        const winner = await Promise.race(requests);
        expect(winner.status).toBe(201);
        expect(winner.body).toMatchObject({ role: kind === "viewer" ? "viewer" : "admin" });
        expectPersistedUser(winner, 20);
        writes.release(1);
        const results = await Promise.all(requests);
        expect(results.filter((result) => result.status === 201)).toHaveLength(1);
        expect(results.find((result) => result.status !== 201)).toEqual({
          status: 200, body: winner.body,
        });
        expect(mocks.rows).toHaveLength(before.length + 1);
        expect(mocks.rows.slice(0, before.length)).toEqual(before);

        const retry = await provision(forgedBody);
        expect(retry).toEqual({ status: 200, body: winner.body });
        expectPersistedUser(retry, 20);
        expect(await provision(forgedBody)).toEqual(retry);
        expect(mocks.insertReturning).toHaveBeenCalledTimes(2);
        expect(mocks.update).not.toHaveBeenCalled();
        expect(mocks.audit).not.toHaveBeenCalled();
      } finally {
        writes.releaseAll();
        await Promise.allSettled(requests);
      }
    },
  );

  it.each([
    { original: "viewer", allowlisted: false, expected: "viewer" },
    { original: "viewer", allowlisted: true, expected: "admin" },
    { original: "admin", allowlisted: false, expected: "admin" },
  ] as const)(
    "simultaneously relinks $original with allowlisted=$allowlisted without duplicating or downgrading the account",
    async ({ original, allowlisted, expected }) => {
      vi.stubEnv("ADMIN_EMAILS", allowlisted ? email : adminEmail);
      mocks.rows.push(row({ clerkId: "old_clerk_identity", role: original }));
      const before = structuredClone(mocks.rows);
      const writes = overlappingWrites();
      mocks.updateReturning.mockImplementation(writes.wait);
      const requests = [provision(forgedBody), provision(forgedBody)];
      try {
        await writes.arrived;
        expect(mocks.rows).toEqual(before);
        expect(mocks.findFirst).toHaveBeenCalledTimes(4);
        expect(mocks.updateWhere.mock.calls).toEqual([
          [{ column: "id", value: 10 }], [{ column: "id", value: 10 }],
        ]);
        writes.release(0);
        const first = await Promise.race(requests);
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({ id: 10, clerkId, email, role: expected });
        expectPersistedUser(first, 10);
        writes.release(1);
        for (const result of await Promise.all(requests)) {
          expect(result).toEqual(first);
          expectPersistedUser(result, 10);
        }
        expect(mocks.rows).toEqual([before[0], { ...before[1], clerkId, role: expected }]);
        expect(mocks.audit).toHaveBeenCalledTimes(2);
        expect(await provision(forgedBody)).toEqual(first);
        expect(mocks.updateReturning).toHaveBeenCalledTimes(2);
        expect(mocks.audit).toHaveBeenCalledTimes(2);
        expect(mocks.insert).not.toHaveBeenCalled();
        expect(mocks.select).not.toHaveBeenCalled();
      } finally {
        writes.releaseAll();
        await Promise.allSettled(requests);
      }
    },
  );
});

describe("POST /me/provision — write failure recovery", () => {
  const failure = { status: 500, body: { error: "Internal server error" } };

  it.each([false, true])("recovers a unique insert conflict (wrapped=%s) using persisted state only", async (wrapped) => {
    const duplicate = Object.assign(new Error("Private duplicate details"), { code: "23505" });
    mocks.insertReturning.mockImplementationOnce(async () => {
      mocks.rows.push(row({ name: "Persisted profile", role: "admin" }));
      throw wrapped ? new Error("Drizzle query failed", { cause: duplicate }) : duplicate;
    });
    const result = await provision(forgedBody);
    expect(result.status).toBe(200);
    expectPersistedUser(result, 10);
    expect(result.body).toMatchObject({ name: "Persisted profile", role: "admin" });
    expect(mocks.findFirst).toHaveBeenLastCalledWith({ where: { column: "clerkId", value: clerkId } });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each(["no row", "email-only row", "lookup failure"])("fails closed on a unique conflict with %s", async (kind) => {
    mocks.insertReturning.mockImplementationOnce(async () => {
      if (kind === "email-only row") mocks.rows.push(row({ clerkId: "different_identity" }));
      if (kind === "lookup failure") mocks.findFirst.mockRejectedValueOnce(new Error("Private read failure"));
      throw Object.assign(new Error("Private duplicate details"), { code: "23505" });
    });
    expect(await provision(forgedBody)).toEqual(failure);
    expect(mocks.findFirst).toHaveBeenCalledTimes(3);
    expect(mocks.findFirst).toHaveBeenLastCalledWith({ where: { column: "clerkId", value: clerkId } });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each([
    new Error("duplicate key violates unique constraint 23505"),
    Object.assign(new Error("Private database failure"), { code: "08006" }),
    new Error("Drizzle query failed", { cause: { code: "23503" } }),
  ])("does not recover unrelated insert errors even when an account exists: %s", async (error) => {
    mocks.insertReturning.mockImplementationOnce(async () => {
      mocks.rows.push(row());
      throw error;
    });
    expect(await provision(forgedBody)).toEqual(failure);
    expect(mocks.findFirst).toHaveBeenCalledTimes(2);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each(["viewer", "allowlisted admin", "first-user admin"])(
    "retries a failed %s insertion without returning an unpersisted account",
    async (kind) => {
      if (kind === "first-user admin") mocks.rows = [];
      if (kind === "allowlisted admin") vi.stubEnv("ADMIN_EMAILS", email);
      const before = structuredClone(mocks.rows);
      mocks.insertReturning.mockRejectedValueOnce(new Error("Insert failed: private DB details"));

      expect(await provision(forgedBody)).toEqual(failure);
      expect(mocks.rows).toEqual(before);
      expect(mocks.insertReturning).toHaveBeenCalledTimes(1);
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();

      const retry = await provision(forgedBody);
      expect(retry.status).toBe(201);
      expect(retry.body).toMatchObject({ role: kind === "viewer" ? "viewer" : "admin" });
      expectPersistedUser(retry, 20);
      expect(mocks.rows).toHaveLength(before.length + 1);
      expect(mocks.rows.slice(0, before.length)).toEqual(before);

      const repeated = await provision(forgedBody);
      expect(repeated.status).toBe(200);
      expect(repeated.body).toEqual(retry.body);
      expectPersistedUser(repeated, 20);
      expect(mocks.insertReturning).toHaveBeenCalledTimes(2);
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it.each(["email sync", "role upgrade", "email sync and role upgrade"])(
    "retries a failed existing-row %s using persisted state",
    async (kind) => {
      const promotes = kind !== "email sync";
      if (promotes) vi.stubEnv("ADMIN_EMAILS", email);
      mocks.rows.push(row({
        email: kind === "role upgrade" ? email : "stale@tigongolfcarts.com",
      }));
      const before = structuredClone(mocks.rows);
      mocks.updateReturning.mockRejectedValueOnce(new Error("Update failed: private DB details"));

      expect(await provision(forgedBody)).toEqual(failure);
      expect(mocks.rows).toEqual(before);
      expect(mocks.set).toHaveBeenCalledExactlyOnceWith({
        email, ...(promotes ? { role: "admin" } : {}),
      });
      expect(mocks.updateWhere).toHaveBeenCalledExactlyOnceWith({ column: "id", value: 10 });

      const retry = await provision(forgedBody);
      expect(retry.status).toBe(200);
      expect(retry.body).toMatchObject({ email, role: promotes ? "admin" : "viewer" });
      expectPersistedUser(retry, 10);
      expect(mocks.rows).toHaveLength(before.length);
      expect(mocks.rows[0]).toEqual(before[0]);

      expect(await provision(forgedBody)).toEqual(retry);
      expect(mocks.updateReturning).toHaveBeenCalledTimes(2);
      expect(mocks.insert).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "retries a failed email relink with allowlisted=%s without creating another account",
    async (allowlisted) => {
      if (allowlisted) vi.stubEnv("ADMIN_EMAILS", email);
      mocks.rows.push(row({ clerkId: "old_clerk_identity" }));
      const before = structuredClone(mocks.rows);
      mocks.updateReturning.mockRejectedValueOnce(new Error("Relink failed: private DB details"));

      expect(await provision(forgedBody)).toEqual(failure);
      expect(mocks.rows).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(mocks.set).toHaveBeenCalledExactlyOnceWith({
        clerkId, ...(allowlisted ? { role: "admin" } : {}),
      });
      expect(mocks.updateWhere).toHaveBeenCalledExactlyOnceWith({ column: "id", value: 10 });

      const retry = await provision(forgedBody);
      expect(retry.status).toBe(200);
      expect(retry.body).toMatchObject({ role: allowlisted ? "admin" : "viewer" });
      expectPersistedUser(retry, 10);
      expect(mocks.rows).toHaveLength(before.length);
      expect(mocks.rows[0]).toEqual(before[0]);
      expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        actorUserId: 10, entityId: "10", action: "user.clerk_id_relinked",
        metadata: { previousClerkId: "old_clerk_identity", newClerkId: clerkId },
      }));

      expect(await provision(forgedBody)).toEqual(retry);
      expect(mocks.updateReturning).toHaveBeenCalledTimes(2);
      expect(mocks.audit).toHaveBeenCalledTimes(1);
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );

  it.each([false, true].flatMap((allowlisted) =>
    ["audit insert", "commit"].map((stage) => ({ allowlisted, stage })),
  ))(
    "rolls back a failed $stage and retries with a durable audit, allowlisted=$allowlisted",
    async ({ allowlisted, stage }) => {
      if (allowlisted) vi.stubEnv("ADMIN_EMAILS", email);
      mocks.rows.push(row({ clerkId: "old_clerk_identity" }));
      const before = structuredClone(mocks.rows);
      (stage === "audit insert" ? mocks.audit : mocks.commit)
        .mockRejectedValueOnce(new Error("Storage failed: private DB details"));

      expect(await provision(forgedBody)).toEqual(failure);
      expect(mocks.rows).toEqual(before);
      expect(mocks.auditRows).toEqual([]);
      expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        actorUserId: 10, entityId: "10", action: "user.clerk_id_relinked",
        metadata: { previousClerkId: "old_clerk_identity", newClerkId: clerkId },
      }));

      const retry = await provision(forgedBody);
      expect(retry.status).toBe(200);
      expect(retry.body.role).toBe(allowlisted ? "admin" : "viewer");
      expectPersistedUser(retry, 10);
      expect(mocks.rows).toHaveLength(before.length);
      expect(mocks.auditRows).toEqual([expect.objectContaining({
        actorUserId: 10, actorEmail: email, entityId: "10",
        action: "user.clerk_id_relinked",
        metadata: { previousClerkId: "old_clerk_identity", newClerkId: clerkId },
      })]);
      expect(await provision(forgedBody)).toEqual(retry);
      expect(mocks.auditRows).toHaveLength(1);
      expect(mocks.updateReturning).toHaveBeenCalledTimes(2);
      expect(mocks.audit).toHaveBeenCalledTimes(2);
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );
});
