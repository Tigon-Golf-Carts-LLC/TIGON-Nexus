import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// ── Endpoint tests for POST /global-competitors hostname dedupe ──────────────
//
// The single Add dialog must get the same hostname-normalization dedupe as the
// CSV import: www/non-www, http/https, casing, and paths all map to the same
// business and must be rejected with a 409 the UI can surface.

const hoisted = vi.hoisted(() => ({
  existing: [] as { url: string }[],
  inserted: [] as Record<string, unknown>[],
  // Hostnames the fake DB treats as already present at insert time — simulates
  // a concurrent add winning the race (onConflictDoNothing returns no row).
  conflictHostnames: new Set<string>(),
  nextId: 100,
}));

vi.mock("@workspace/db", () => {
  const db = {
    select: (_cols?: unknown) => ({
      from: (_table: unknown) => ({
        then: (resolve: (v: unknown) => void) => resolve(hoisted.existing),
        orderBy: (..._o: unknown[]) => Promise.resolve(hoisted.existing),
        // loadTrackedSitesByDomain joins website_competitors ↔ websites
        innerJoin: (..._j: unknown[]) => Promise.resolve([]),
      }),
    }),
    insert: (_table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        const returning = async () => {
          if (hoisted.conflictHostnames.has(String(vals.hostname))) return [];
          const row = {
            id: hoisted.nextId++,
            createdAt: new Date("2026-08-05T00:00:00Z"),
            location: null,
            state: null,
            ...vals,
          };
          hoisted.inserted.push(row);
          return [row];
        };
        return {
          returning,
          onConflictDoNothing: (_target?: unknown) => ({ returning }),
        };
      },
    }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
    delete: () => ({ where: () => Promise.resolve() }),
    query: { globalCompetitorsTable: { findFirst: async () => null } },
  };
  return { db, globalCompetitorsTable: {}, websiteCompetitorsTable: {}, websitesTable: {} };
});

vi.mock("drizzle-orm", () => ({
  asc: (col: unknown) => ({ op: "asc", col }),
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
}));

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: number; userEmail?: string }, _res: unknown, next: () => void) => {
    req.userId = 1;
    req.userEmail = "analyst@example.com";
    next();
  },
  requireAnalyst: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn(async () => {}) }));

import globalCompetitorsRouter from "./globalCompetitors";

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

describe("POST /global-competitors — insert race", () => {
  it("returns 409 when the DB unique index drops the row (concurrent add race)", async () => {
    // The pre-insert read sees nothing, but a concurrent request inserts the
    // same hostname first — onConflictDoNothing returns no row, so the route
    // must answer 409 instead of pretending it was created.
    hoisted.conflictHostnames = new Set(["racedcarts.com"]);
    const res = await fetch(`${baseUrl}/global-competitors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Raced Carts", url: "https://racedcarts.com" }),
    });
    expect(res.status).toBe(409);
    expect(hoisted.inserted).toHaveLength(0);
  });
});

beforeEach(async () => {
  hoisted.existing = [];
  hoisted.inserted = [];
  hoisted.conflictHostnames = new Set();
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
  app.use(globalCompetitorsRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function add(body: Record<string, unknown>) {
  return fetch(`${baseUrl}/global-competitors`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /global-competitors hostname dedupe", () => {
  it("creates a competitor when the hostname is new", async () => {
    const res = await add({ name: "Coastal Carts", url: "coastalcarts.com" });
    expect(res.status).toBe(201);
    expect(hoisted.inserted).toHaveLength(1);
    expect(hoisted.inserted[0].url).toBe("https://coastalcarts.com");
  });

  it.each([
    ["www vs non-www", "https://www.coastalcarts.com"],
    ["http vs https", "http://coastalcarts.com"],
    ["different casing", "https://COASTALCARTS.com"],
    ["extra path", "https://coastalcarts.com/fleet"],
    ["bare hostname", "coastalcarts.com"],
  ])("rejects a duplicate with 409 (%s)", async (_label, url) => {
    hoisted.existing = [{ url: "https://coastalcarts.com" }];
    const res = await add({ name: "Coastal Again", url });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/coastalcarts\.com.*already/i);
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("matches even when the EXISTING row has www/http formatting", async () => {
    hoisted.existing = [{ url: "http://WWW.CoastalCarts.com/about" }];
    const res = await add({ name: "Coastal Again", url: "coastalcarts.com" });
    expect(res.status).toBe(409);
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("allows a different hostname (subdomain other than www is distinct)", async () => {
    hoisted.existing = [{ url: "https://coastalcarts.com" }];
    const res = await add({ name: "Shop Coastal", url: "https://shop.coastalcarts.com" });
    expect(res.status).toBe(201);
    expect(hoisted.inserted).toHaveLength(1);
  });

  it("rejects an unparsable URL with 400", async () => {
    const res = await add({ name: "Broken", url: "http://" });
    expect(res.status).toBe(400);
    expect(hoisted.inserted).toHaveLength(0);
  });
});
