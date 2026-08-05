import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// ── Endpoint tests for POST /websites/:websiteId/competitors/from-directory ──
//
// These tests exercise the real route handler (including the real
// AddCompetitorsFromDirectoryBody zod schema) against a stateful in-memory DB
// fake, asserting the added/skipped accounting under: already-tracked domains,
// in-batch duplicates, concurrent-insert conflicts (onConflictDoNothing
// swallowing rows), whitespace-only states, and zero-candidate selections.

// ── Hoisted mutable state (evaluated before all vi.mock factories) ───────────

type DirectoryRow = { id: number; name: string; url: string; state: string | null };
type CompetitorRow = {
  id: number;
  websiteId: number;
  domain: string;
  label: string | null;
  createdAt: Date;
};

const hoisted = vi.hoisted(() => ({
  website: { id: 7, domain: "flagship.example.com" } as { id: number; domain: string } | null,
  // Rows returned by the global-directory select
  directory: [] as { id: number; name: string; url: string; state: string | null }[],
  // Rows returned by the "existing competitors for this site" select
  existing: [] as { domain: string }[],
  // Domains that the DB unique constraint will reject at insert time even
  // though the existing-select didn't return them — simulates a concurrent
  // insert racing between the SELECT and the INSERT.
  conflictDomains: new Set<string>(),
  inserted: [] as unknown[],
  nextId: 1000,
}));

// ── Sentinels for the tables the route touches ────────────────────────────────

const tables = vi.hoisted(() => ({
  websiteCompetitorsTable: { __table: "website_competitors", domain: "domain", websiteId: "websiteId" },
  globalCompetitorsTable: { __table: "global_competitors" },
}));

// ── Mock @workspace/db with a stateful fake ──────────────────────────────────

vi.mock("@workspace/db", () => {
  const db = {
    query: {
      websitesTable: {
        findFirst: async () => hoisted.website,
      },
    },
    select: (_cols?: unknown) => ({
      from: (table: unknown) => {
        const rows =
          table === tables.globalCompetitorsTable
            ? () => hoisted.directory
            : () => hoisted.existing;
        const thenable = {
          where: (_w: unknown) => ({
            then: (resolve: (v: unknown) => void) => resolve(rows()),
            orderBy: (..._o: unknown[]) => Promise.resolve(rows()),
          }),
          orderBy: (..._o: unknown[]) => Promise.resolve(rows()),
          then: (resolve: (v: unknown) => void) => resolve(rows()),
        };
        return thenable;
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>[] | Record<string, unknown>) => {
        const list = Array.isArray(vals) ? vals : [vals];
        return {
          onConflictDoNothing: () => ({
            returning: async (): Promise<CompetitorRow[]> => {
              if (table !== tables.websiteCompetitorsTable) return [];
              const created: CompetitorRow[] = [];
              for (const v of list) {
                const domain = String(v.domain);
                if (hoisted.conflictDomains.has(domain.toLowerCase())) continue;
                hoisted.conflictDomains.add(domain.toLowerCase());
                const row: CompetitorRow = {
                  id: hoisted.nextId++,
                  websiteId: Number(v.websiteId),
                  domain,
                  label: (v.label as string | null) ?? null,
                  createdAt: new Date("2026-08-05T00:00:00Z"),
                };
                hoisted.inserted.push(row);
                created.push(row);
              }
              return created;
            },
          }),
          returning: async () => [],
        };
      },
    }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
    delete: () => ({ where: () => ({ returning: async () => [] }) }),
  };
  return {
    db,
    websitesTable: {},
    websitePriorityKeywordsTable: {},
    websiteCompetitorsTable: tables.websiteCompetitorsTable,
    globalCompetitorsTable: tables.globalCompetitorsTable,
    competitorStrategyNotesTable: {},
    usersTable: {},
    serpRecommendationsTable: {},
    serpRecommendationStepCompletionsTable: {},
    websiteSitemapsTable: {},
  };
});

// ── Stub drizzle-orm (imported by the router module) ─────────────────────────

vi.mock("drizzle-orm", () => ({
  and: (...args: unknown[]) => ({ op: "and", args }),
  asc: (col: unknown) => ({ op: "asc", col }),
  desc: (col: unknown) => ({ op: "desc", col }),
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  ilike: (col: unknown, val: unknown) => ({ op: "ilike", col, val }),
  inArray: (col: unknown, vals: unknown[]) => ({ op: "inArray", col, vals }),
  sql: Object.assign((strings: TemplateStringsArray, ...vals: unknown[]) => ({ strings, vals }), {
    raw: (s: string) => s,
  }),
}));

// ── Bypass auth middleware (accounting behavior is under test, not auth) ─────

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: number; userEmail?: string }, _res: unknown, next: () => void) => {
    req.userId = 1;
    req.userEmail = "analyst@example.com";
    next();
  },
  requireAnalyst: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

// ── Stub heavy service deps imported by the router module ────────────────────

vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn(async () => {}) }));
vi.mock("../lib/serpService", () => ({
  getSerpConfigWithCost: async () => null,
  upsertSerpConfig: async () => {},
  ensureSerpConfig: vi.fn(async () => {}),
  getShareOfVoice: async () => null,
  getKeywordRankings: async () => null,
  getCompetitorMovements: async () => null,
  getSerpFeatureOwnership: async () => null,
  runSerpTracking: async () => ({}),
  runSerpTrackingForSite: async () => ({}),
  getCompetitorKeywordProfile: async () => null,
  discoverCompetitorKeywords: async () => ({}),
  estimateRankedKeywordsCost: () => 0,
  RANKED_KEYWORDS_DEFAULT_LIMIT: 100,
  RANKED_KEYWORDS_TASK_COST_USD: 0,
  RANKED_KEYWORDS_PER_RESULT_COST_USD: 0,
  DataForSeoNotConfiguredError: class extends Error {},
  DiscoveryFailedError: class extends Error {},
}));
vi.mock("../lib/serpAiService", () => ({
  generateSerpRecommendations: async () => ({}),
  listSerpRecommendations: async () => [],
  latestSerpRun: async () => null,
  resolveActionType: () => "other",
  NoSerpDataError: class extends Error {},
}));
vi.mock("../lib/sitemapService", () => ({
  crawlSitemap: async () => ({ pageCount: 0 }),
  crawlOneSitemap: async () => ({ pageCount: 0 }),
  listSitemaps: async () => [],
}));
vi.mock("../lib/aiService", () => ({ GenerationInProgressError: class extends Error {} }));
vi.mock("../lib/featureFlags", () => ({
  simulatedDataEnabled: () => false,
  SIMULATED_DISABLED_MESSAGE: "disabled",
}));
vi.mock("../lib/dataForSeo", () => ({ dataForSeoConfigured: () => false }));
vi.mock("../lib/serpStrategyService", () => ({
  listPageFocusKeywords: async () => [],
  setPageFocusKeyword: async () => ({}),
  listDeclines: async () => [],
  createDecline: async () => ({}),
  updateRecommendationUrl: async () => ({}),
  buildStrategyNotesMarkdown: () => "",
}));

// ── Import the real router AFTER all mocks are registered ────────────────────

import competitorsRouter from "./competitors";

// ── Server lifecycle ──────────────────────────────────────────────────────────

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

async function startServer(): Promise<string> {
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
  app.use(competitorsRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  hoisted.website = { id: 7, domain: "flagship.example.com" };
  hoisted.directory = [];
  hoisted.existing = [];
  hoisted.conflictDomains = new Set();
  hoisted.inserted = [];
  baseUrl = await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function post(states: unknown, websiteId = 7) {
  const res = await fetch(`${baseUrl}/websites/${websiteId}/competitors/from-directory`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ states }),
  });
  return res;
}

function dir(id: number, name: string, url: string, state: string | null): DirectoryRow {
  return { id, name, url, state };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("POST /websites/:websiteId/competitors/from-directory", () => {
  it("adds all matching candidates for a state and counts none skipped", async () => {
    hoisted.directory = [
      dir(1, "Alpha Carts", "https://alphacarts.com/listings", "Florida"),
      dir(2, "Beta Carts", "https://betacarts.com", "Florida"),
      dir(3, "Gamma Carts", "https://gammacarts.com", "Texas"),
    ];

    const res = await post(["Florida"]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { added: number; skipped: number; competitors: { domain: string }[] };
    expect(body.added).toBe(2);
    expect(body.skipped).toBe(0);
    expect(body.competitors.map((c) => c.domain).sort()).toEqual([
      "alphacarts.com",
      "betacarts.com",
    ]);
  });

  it("skips domains that are already tracked (case-insensitively)", async () => {
    hoisted.directory = [
      dir(1, "Alpha Carts", "https://AlphaCarts.com", "Florida"),
      dir(2, "Beta Carts", "https://betacarts.com", "Florida"),
    ];
    // Already tracked with different casing in the DB
    hoisted.existing = [{ domain: "ALPHACARTS.COM" }];
    hoisted.conflictDomains = new Set(["alphacarts.com"]);

    const res = await post(["florida"]); // state matching is case-insensitive too
    expect(res.status).toBe(200);
    const body = (await res.json()) as { added: number; skipped: number };
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(1);
    expect(hoisted.inserted).toHaveLength(1);
  });

  it("dedupes duplicate domains within the same batch and counts them as skipped", async () => {
    hoisted.directory = [
      dir(1, "Alpha North", "https://alphacarts.com/north", "Georgia"),
      dir(2, "Alpha South", "https://ALPHACARTS.com/south", "Georgia"),
      dir(3, "Beta", "https://betacarts.com", "Georgia"),
    ];

    const res = await post(["Georgia"]);
    const body = (await res.json()) as { added: number; skipped: number; competitors: { domain: string }[] };
    expect(body.added).toBe(2);
    expect(body.skipped).toBe(1);
    // Only one row for alphacarts.com was ever inserted
    const domains = hoisted.inserted.map((r) => (r as CompetitorRow).domain);
    expect(domains.filter((d) => d === "alphacarts.com")).toHaveLength(1);
  });

  it("counts rows swallowed by onConflictDoNothing (concurrent insert) as skipped, not added", async () => {
    hoisted.directory = [
      dir(1, "Alpha", "https://alphacarts.com", "Ohio"),
      dir(2, "Beta", "https://betacarts.com", "Ohio"),
    ];
    // The existing-select sees neither domain, but a concurrent request
    // inserts betacarts.com between the SELECT and the INSERT — the unique
    // constraint rejects it and onConflictDoNothing drops the row silently.
    hoisted.existing = [];
    hoisted.conflictDomains = new Set(["betacarts.com"]);

    const res = await post(["Ohio"]);
    const body = (await res.json()) as { added: number; skipped: number; competitors: { domain: string }[] };
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(1);
    expect(body.competitors.map((c) => c.domain)).toEqual(["alphacarts.com"]);
    // added + skipped always equals the candidate count — nothing miscounted
    expect(body.added + body.skipped).toBe(2);
  });

  it("rejects whitespace-only states with 400 (never treats them as match-everything)", async () => {
    hoisted.directory = [dir(1, "Alpha", "https://alphacarts.com", "Florida")];

    const res = await post(["   ", "\t"]);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/at least one state/i);
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("rejects an empty states array with 400 (zod schema)", async () => {
    const res = await post([]);
    expect(res.status).toBe(400);
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("returns added=0 skipped=0 for a state with zero directory candidates", async () => {
    hoisted.directory = [dir(1, "Alpha", "https://alphacarts.com", "Florida")];

    const res = await post(["Wyoming"]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { added: number; skipped: number; competitors: unknown[] };
    expect(body).toEqual({ added: 0, skipped: 0, competitors: [] });
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("returns added=0 and counts every candidate skipped when all are already tracked", async () => {
    hoisted.directory = [
      dir(1, "Alpha", "https://alphacarts.com", "Florida"),
      dir(2, "Beta", "https://betacarts.com", "Florida"),
    ];
    hoisted.existing = [{ domain: "alphacarts.com" }, { domain: "betacarts.com" }];
    hoisted.conflictDomains = new Set(["alphacarts.com", "betacarts.com"]);

    const res = await post(["Florida"]);
    const body = (await res.json()) as { added: number; skipped: number; competitors: unknown[] };
    expect(body).toEqual({ added: 0, skipped: 2, competitors: [] });
    expect(hoisted.inserted).toHaveLength(0);
  });

  it("falls back to string parsing for non-URL directory entries and skips unparsable ones", async () => {
    hoisted.directory = [
      // No scheme — new URL() throws, fallback strips path
      dir(1, "Bare", "barecarts.com/inventory", "Utah"),
      // Empty URL — yields no domain, must count as skipped
      dir(2, "Broken", "   ", "Utah"),
    ];

    const res = await post(["Utah"]);
    const body = (await res.json()) as { added: number; skipped: number; competitors: { domain: string }[] };
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(1);
    expect(body.competitors[0].domain).toBe("barecarts.com");
  });

  it("matches states whose directory value has surrounding whitespace", async () => {
    hoisted.directory = [dir(1, "Alpha", "https://alphacarts.com", "  Florida  ")];

    const res = await post([" florida "]);
    const body = (await res.json()) as { added: number; skipped: number };
    expect(body.added).toBe(1);
    expect(body.skipped).toBe(0);
  });

  it("returns 404 when the website does not exist", async () => {
    hoisted.website = null;
    const res = await post(["Florida"], 999);
    expect(res.status).toBe(404);
  });
});
