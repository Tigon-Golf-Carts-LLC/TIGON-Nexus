vi.mock("./nexusSkills", () => ({ assignedSkillInstructions: vi.fn(async () => ({ ids: [], content: "" })) }));
import { describe, it, expect, beforeEach, vi } from "vitest";

// ── Mocks ────────────────────────────────────────────────────────────────────
// generateInsights records a contextSummary on the ai_runs row it inserts.
// These tests mock the DB + Anthropic layers and assert that the recorded
// summary matches the strategy inputs actually available to the prompt:
//   - site scope: counts equal the strategy list lengths / notes flag
//   - portfolio scope: all-zero summary (no strategy inputs are sent)

const hoisted = vi.hoisted(() => ({
  insertedRuns: [] as Record<string, unknown>[],
  website: null as Record<string, unknown> | null,
  focusKeywords: [] as unknown[],
  declines: [] as unknown[],
  completions: [] as unknown[],
  competitorNotes: [] as unknown[],
}));

vi.mock("drizzle-orm", () => ({
  eq: () => ({ op: "eq" }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  gte: () => ({ op: "gte" }),
  desc: () => ({ op: "desc" }),
  inArray: () => ({ op: "inArray" }),
  isNull: () => ({ op: "isNull" }),
}));

vi.mock("@workspace/db", () => {
  // Thenable query builder: every select resolves to an empty rowset,
  // regardless of how far the from/where/orderBy/limit chain goes.
  const makeSelect = () => {
    const builder: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "limit"]) {
      builder[m] = () => builder;
    }
    builder.then = (resolve: (rows: unknown[]) => unknown) => resolve([]);
    return builder;
  };
  const db = {
    query: {
      aiRunsTable: { findFirst: async () => undefined },
      websitesTable: { findFirst: async () => hoisted.website },
    },
    select: () => makeSelect(),
    insert: (table: unknown) => ({
      values: (v: Record<string, unknown> | Record<string, unknown>[]) => ({
        returning: async () => {
          const rows = Array.isArray(v) ? v : [v];
          if (table === "aiRunsTable") {
            hoisted.insertedRuns.push(...rows);
          }
          return rows.map((r, i) => ({ id: i + 1, ...r }));
        },
      }),
    }),
    delete: () => ({ where: async () => undefined }),
  };
  return {
    db,
    websitesTable: "websitesTable",
    connectionsTable: "connectionsTable",
    websiteTopQueriesTable: "websiteTopQueriesTable",
    websiteDailyMetricsTable: "websiteDailyMetricsTable",
    websiteBreakdownsTable: "websiteBreakdownsTable",
    aiInsightsTable: "aiInsightsTable",
    aiRunsTable: "aiRunsTable",
    aiDigestsTable: "aiDigestsTable",
  };
});

vi.mock("@workspace/integrations-anthropic-ai", () => ({
  anthropic: {
    messages: {
      create: async () => ({
        content: [{ type: "text", text: '{"insights": []}' }],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
    },
  },
}));

vi.mock("./serpService", () => ({ buildCompetitorContext: async () => null }));
vi.mock("./alertService", () => ({ recentAlertsForContext: async () => [] }));
vi.mock("./technicalSeoService", () => ({ buildTechnicalContext: async () => null }));
vi.mock("./aiVisibilityService", () => ({ buildAiVisibilityContext: async () => null }));
vi.mock("./attributionService", () => ({ buildAttributionContext: async () => null }));
vi.mock("./annotationService", () => ({ buildAnnotationContext: async () => [] }));
vi.mock("./serpStrategyService", () => ({
  listPageFocusKeywords: async () => hoisted.focusKeywords,
  listDeclines: async () => hoisted.declines,
  listStepCompletions: async () => hoisted.completions,
  listCompetitorNotes: async () => hoisted.competitorNotes,
}));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { generateInsights } from "./aiService";

function makeFocus(i: number) {
  return { id: i, websiteId: 5, url: `https://x.com/p-${i}`, focusKeyword: `kw ${i}` };
}
function makeDecline(i: number) {
  return {
    id: i,
    websiteId: 5,
    keyword: `k ${i}`,
    targetPageUrl: null,
    suggestedTitle: `t ${i}`,
    reason: `r ${i}`,
    declinedAt: new Date("2026-08-01T00:00:00Z"),
  };
}
function makeCompletion(i: number) {
  return {
    id: i,
    websiteId: 5,
    keyword: `k ${i}`,
    stepText: `s ${i}`,
    actionType: "update",
    completedAt: new Date("2026-08-01T00:00:00Z"),
  };
}

beforeEach(() => {
  hoisted.insertedRuns.length = 0;
  hoisted.focusKeywords = [];
  hoisted.declines = [];
  hoisted.completions = [];
  hoisted.competitorNotes = [];
  hoisted.website = null;
});

describe("generateInsights contextSummary recording", () => {
  it("site scope: recorded counts equal the strategy inputs included in the prompt", async () => {
    hoisted.website = {
      id: 5,
      domain: "example.com",
      strategyNotes: "Focus on used carts.",
      healthScore: 80,
      dataStatus: "ok",
      clicks7d: 100,
      impressions7d: 1000,
      ctr7d: "0.1",
      avgPosition7d: "4.2",
      clicksChange: "1",
      impressionsChange: "2",
    };
    hoisted.focusKeywords = [makeFocus(1), makeFocus(2), makeFocus(3)];
    hoisted.declines = [makeDecline(1), makeDecline(2)];
    hoisted.completions = [makeCompletion(1)];

    const result = await generateInsights("site", 5, "test", true);
    expect(result.cached).toBe(false);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 3,
      declinedPlays: 2,
      completedSteps: 1,
      hasStrategyNotes: true,
    });
  });

  it("site scope: notes flag is false when strategyNotes are blank", async () => {
    hoisted.website = {
      id: 5,
      domain: "example.com",
      strategyNotes: "   ",
      clicks7d: 0,
      impressions7d: 0,
    };
    hoisted.focusKeywords = [makeFocus(1)];

    await generateInsights("site", 5, "test", true);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 1,
      declinedPlays: 0,
      completedSteps: 0,
      hasStrategyNotes: false,
    });
  });

  it("portfolio scope: records an all-zero summary even when sites have strategy data", async () => {
    // Strategy data exists in the store, but portfolio runs never load it —
    // the transparency line must honestly record zero strategy inputs.
    hoisted.focusKeywords = [makeFocus(1), makeFocus(2)];
    hoisted.declines = [makeDecline(1)];
    hoisted.completions = [makeCompletion(1)];

    const result = await generateInsights("portfolio", null, "test", true);
    expect(result.cached).toBe(false);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 0,
      declinedPlays: 0,
      completedSteps: 0,
      hasStrategyNotes: false,
    });
  });
});
