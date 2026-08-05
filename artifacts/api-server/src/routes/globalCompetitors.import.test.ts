import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// ── Endpoint tests for POST /global-competitors/import ──────────────────────
//
// Exercises the real route handler (including the real
// ImportGlobalCompetitorsBody zod schema) against a stateful in-memory DB
// fake, asserting the dedupe/skip accounting: www/scheme-insensitive hostname
// dedupe against existing rows, in-batch dedupe, invalid-URL and blank-name
// rows counted as skipped, and accurate added/skipped/skippedHostnames.

type CompetitorRow = {
  id: number;
  name: string;
  url: string;
  location: string | null;
  state: string | null;
  createdAt: Date;
};

const hoisted = vi.hoisted(() => ({
  // Rows returned by the "existing competitors" select ({ url } projection).
  existing: [] as { url: string }[],
  inserted: [] as Record<string, unknown>[],
  // Hostnames the fake DB treats as already present at insert time — simulates
  // a concurrent import winning the race (onConflictDoNothing drops the row).
  conflictHostnames: new Set<string>(),
  nextId: 100,
}));

vi.mock("@workspace/db", () => {
  const db = {
    query: {
      globalCompetitorsTable: { findFirst: async () => null },
    },
    select: (_cols?: unknown) => ({
      from: (_table: unknown) => ({
        orderBy: (..._o: unknown[]) => Promise.resolve(hoisted.existing),
        then: (resolve: (v: unknown) => void) => resolve(hoisted.existing),
      }),
    }),
    insert: (_table: unknown) => ({
      values: (vals: Record<string, unknown>[] | Record<string, unknown>) => {
        const returning = async (): Promise<CompetitorRow[]> => {
          const list = Array.isArray(vals) ? vals : [vals];
          return list
            .filter((v) => !hoisted.conflictHostnames.has(String(v.hostname)))
            .map((v) => {
              hoisted.inserted.push(v);
              return {
                id: hoisted.nextId++,
                name: String(v.name),
                url: String(v.url),
                hostname: String(v.hostname),
                location: (v.location as string | null) ?? null,
                state: (v.state as string | null) ?? null,
                createdAt: new Date("2026-08-05T00:00:00Z"),
              };
            });
        };
        return {
          returning,
          onConflictDoNothing: (_target?: unknown) => ({ returning }),
        };
      },
    }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
    delete: () => ({ where: () => ({ returning: async () => [] }) }),
  };
  return {
    db,
    globalCompetitorsTable: {
      id: "id",
      url: "url",
      name: "name",
    },
  };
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

const writeAuditLog = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog }));

import globalCompetitorsRouter from "./globalCompetitors";

let server: ReturnType<express.Express["listen"]>;
let baseUrl = "";

async function startServer(): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { log: { error: () => void } }).log = { error: () => {} };
    next();
  });
  app.use(globalCompetitorsRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  hoisted.existing = [];
  hoisted.inserted = [];
  hoisted.conflictHostnames = new Set();
  writeAuditLog.mockClear();
  baseUrl = await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

type ImportResponse = { added: number; skipped: number; skippedHostnames: string[] };

async function post(rows: unknown): Promise<{ status: number; body: ImportResponse }> {
  const res = await fetch(`${baseUrl}/global-competitors/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rows }),
  });
  return { status: res.status, body: (await res.json()) as ImportResponse };
}

describe("POST /global-competitors/import", () => {
  it("imports fresh rows and reports zero skipped", async () => {
    const { status, body } = await post([
      { name: "Alpha Carts", url: "alphacarts.com", location: "Tampa", state: "Florida" },
      { name: "Beta Carts", url: "https://betacarts.com/listings" },
    ]);
    expect(status).toBe(200);
    expect(body).toEqual({ added: 2, skipped: 0, skippedHostnames: [] });
    expect(hoisted.inserted).toHaveLength(2);
    // Scheme-less URLs are normalized on insert.
    expect(hoisted.inserted[0].url).toBe("https://alphacarts.com");
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
  });

  it("dedupes against existing rows regardless of www, scheme, case, and path", async () => {
    hoisted.existing = [{ url: "https://www.AlphaCarts.com/some/page" }];
    const { body } = await post([
      { name: "Alpha again", url: "http://alphacarts.com" },
      { name: "Alpha www", url: "WWW.ALPHACARTS.COM" },
      { name: "Fresh", url: "https://freshcarts.com" },
    ]);
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(2);
    expect(body.skippedHostnames).toEqual(["alphacarts.com", "alphacarts.com"]);
    expect(hoisted.inserted.map((r) => r.url)).toEqual(["https://freshcarts.com"]);
  });

  it("dedupes duplicates within the same batch (first occurrence wins)", async () => {
    const { body } = await post([
      { name: "First", url: "https://dupe.com" },
      { name: "Second", url: "www.dupe.com/other" },
      { name: "Third", url: "http://DUPE.com" },
    ]);
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(2);
    expect(body.skippedHostnames).toEqual(["dupe.com", "dupe.com"]);
    expect(hoisted.inserted.map((r) => r.name)).toEqual(["First"]);
  });

  it("counts unparseable URLs and blank names as skipped without hostnames", async () => {
    const { body } = await post([
      { name: "Bad URL", url: "http://" },
      { name: "   ", url: "https://blankname.com" },
      { name: "Good", url: "https://good.com" },
    ]);
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(2);
    // Invalid rows are skipped but contribute no hostname entries.
    expect(body.skippedHostnames).toEqual([]);
    expect(hoisted.inserted.map((r) => r.name)).toEqual(["Good"]);
  });

  it("keeps counts accurate on a mixed large batch and skips the audit log when nothing is added", async () => {
    hoisted.existing = [{ url: "https://existing.com" }];
    const mixed = await post([
      { name: "Existing dupe", url: "www.existing.com" },
      { name: "New A", url: "https://a.com" },
      { name: "In-batch dupe", url: "http://a.com/x" },
      { name: "Broken", url: "http://" },
      { name: "New B", url: "b.com" },
    ]);
    expect(mixed.body).toEqual({
      added: 2,
      skipped: 3,
      skippedHostnames: ["existing.com", "a.com"],
    });

    writeAuditLog.mockClear();
    hoisted.inserted = [];
    hoisted.existing = [{ url: "https://a.com" }, { url: "https://b.com" }, { url: "https://existing.com" }];
    const nothing = await post([{ name: "Dupe", url: "a.com" }]);
    expect(nothing.body.added).toBe(0);
    expect(hoisted.inserted).toHaveLength(0);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("reports rows dropped by the DB unique index (concurrent import race) as skipped", async () => {
    // Neither hostname is visible to the pre-insert read, but a concurrent
    // import wins the race for raced.com — the DB drops it via
    // onConflictDoNothing and it must show up as skipped, not added.
    hoisted.conflictHostnames = new Set(["raced.com"]);
    const { body } = await post([
      { name: "Raced", url: "https://raced.com" },
      { name: "Fresh", url: "https://fresh.com" },
    ]);
    expect(body).toEqual({ added: 1, skipped: 1, skippedHostnames: ["raced.com"] });
    expect(hoisted.inserted.map((r) => r.name)).toEqual(["Fresh"]);
  });

  it("stores the normalized hostname on inserted rows", async () => {
    await post([{ name: "Alpha", url: "https://WWW.Alpha.com/page" }]);
    expect(hoisted.inserted[0].hostname).toBe("alpha.com");
  });

  it("rejects a malformed body with 400", async () => {
    const res = await fetch(`${baseUrl}/global-competitors/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rows: [{ url: "https://noname.com" }] }),
    });
    expect(res.status).toBe(400);
  });
});
