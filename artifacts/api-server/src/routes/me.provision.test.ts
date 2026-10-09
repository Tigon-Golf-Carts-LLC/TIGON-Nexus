import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

const mocks = vi.hoisted(() => ({
  userId: "clerk-real" as string | null,
  getUser: vi.fn(),
  findFirst: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  select: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: mocks.userId }),
  clerkClient: { users: { getUser: mocks.getUser } },
}));
vi.mock("@workspace/db", () => ({
  db: {
    query: { usersTable: { findFirst: mocks.findFirst } },
    insert: mocks.insert,
    select: mocks.select,
    update: mocks.update,
  },
  usersTable: {},
}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn() }));

import router from "./me";

let server: ReturnType<express.Express["listen"]>;
let url: string;
const clerkUser = (email = "member@tigongolfcarts.com", status = "verified") => ({
  primaryEmailAddressId: "primary",
  emailAddresses: [{ id: "primary", emailAddress: email, verification: { status } }],
  firstName: "Team",
  lastName: "Member",
  imageUrl: "https://example.com/clerk.png",
});

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(router);
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/me/provision`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.userId = "clerk-real";
  mocks.getUser.mockResolvedValue(clerkUser());
  mocks.findFirst.mockResolvedValue(undefined);
  mocks.select.mockReturnValue({ from: () => ({ limit: async () => [{ id: 1 }] }) });
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.values.mockImplementation((data) => ({
    returning: async () => [{ id: 2, ...data, createdAt: new Date("2026-01-01") }],
  }));
  vi.stubEnv("ADMIN_EMAILS", "admin@tigongolfcarts.com");
});
afterAll(() => vi.unstubAllEnvs());

function post(body?: unknown) {
  return fetch(url, {
    method: "POST",
    ...(body === undefined ? {} : {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

function expectNoDatabaseAccess() {
  for (const fn of [mocks.findFirst, mocks.insert, mocks.update, mocks.select]) {
    expect(fn).not.toHaveBeenCalled();
  }
}

describe("POST /me/provision profile validation", () => {
  it.each([
    undefined, [], ["name"], { name: 42 }, { name: null }, { name: {} },
    { name: [] }, { avatarUrl: false }, { avatarUrl: null }, { avatarUrl: {} },
    { avatarUrl: [] },
  ])("rejects an invalid or missing profile: %j", async (body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Expected a profile object with optional string fields: name and avatarUrl.",
    });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expectNoDatabaseAccess();
  });

  it.each(['{"name":', "null", '"profile"', "42", "true"])(
    "rejects malformed JSON or a primitive JSON body: %s", async (body) => {
      const response = await fetch(url, {
        method: "POST", headers: { "content-type": "application/json" }, body,
      });
      expect(response.status).toBe(400);
      expectNoDatabaseAccess();
    },
  );

  it("accepts omitted fields and falls back to Clerk profile values", async () => {
    const response = await post({});
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      name: "Team Member", avatarUrl: "https://example.com/clerk.png",
    });
  });

  it("accepts string profile fields but ignores forged identity and role", async () => {
    const response = await post({
      name: "Display Name", avatarUrl: "https://example.com/profile.png",
      clerkId: "forged", email: "admin@tigongolfcarts.com", role: "admin",
    });
    expect(response.status).toBe(201);
    expect(mocks.getUser).toHaveBeenCalledWith("clerk-real");
    expect(mocks.values).toHaveBeenCalledWith({
      clerkId: "clerk-real", email: "member@tigongolfcarts.com", role: "viewer",
      name: "Display Name", avatarUrl: "https://example.com/profile.png",
    });
  });

  it("requires authentication even when the body is missing", async () => {
    mocks.userId = null;
    expect((await post()).status).toBe(401);
    expect(mocks.getUser).not.toHaveBeenCalled();
    expectNoDatabaseAccess();
  });

  it.each([
    ["outsider@example.com", "verified"],
    ["member@tigongolfcarts.com", "unverified"],
    ["member@tigongolfcarts.com.evil.example", "verified"],
  ])("rejects disallowed Clerk identity %s (%s) despite a forged body", async (email, status) => {
    mocks.getUser.mockResolvedValue(clerkUser(email, status));
    const response = await post({ email: "admin@tigongolfcarts.com", role: "admin" });
    expect(response.status).toBe(403);
    expectNoDatabaseAccess();
  });
});
