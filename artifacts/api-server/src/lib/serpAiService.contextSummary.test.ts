vi.mock("./nexusSkills", () => ({ assignedSkillInstructions: vi.fn(async () => ({ ids: [], content: "" })) }));
import { describe, it, expect, beforeEach, vi } from "vitest";

// ── Mocks ────────────────────────────────────────────────────────────────────
// generateSerpRecommendations records a transparency contextSummary inline on
// the ai_runs row it inserts. These tests mock the DB + Anthropic + context
// providers and assert the recorded summary equals the strategy context that
// was actually built for the prompt:
//   - focusKeywords  = size of the focus-keywords map
//   - declinedPlays  = declines list length
//   - completedSteps = completions list length
//   - hasStrategyNotes = whether the website has non-blank strategy notes

const hoisted = vi.hoisted(() => ({
  insertedRuns: [] as Record<string, unknown>[],
  website: null as Record<string, unknown> | null,
  focusKeywords: new Map<string, string>(),
  declines: [] as unknown[],
  completions: [] as unknown[],
  competitorNotes: [] as unknown[],
  prompts: [] as string[],
}));

vi.mock("drizzle-orm", () => ({
  eq: () => ({ op: "eq" }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  gte: () => ({ op: "gte" }),
  desc: () => ({ op: "desc" }),
}));

vi.mock("@workspace/db", () => {
  // Thenable query builder: every select resolves to an empty rowset.
  const makeSelect = () => {
    const builder: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "limit"]) {
      builder[m] = () => builder;
    }
    builder.then = (resolve: (rows: unknown[]) => unknown) => resolve([]);
    return builder;
  };
  const insert = (table: unknown) => ({
    values: (v: Record<string, unknown> | Record<string, unknown>[]) => ({
      returning: async () => {
        const rows = Array.isArray(v) ? v : [v];
        if (table === "aiRunsTable") {
          hoisted.insertedRuns.push(...rows);
        }
        return rows.map((r, i) => ({ id: i + 1, createdAt: new Date(), ...r }));
      },
    }),
  });
  const tx = {
    insert,
    delete: () => ({ where: async () => undefined }),
  };
  const db = {
    query: {
      aiRunsTable: { findFirst: async () => undefined },
      websitesTable: { findFirst: async () => hoisted.website },
    },
    select: () => makeSelect(),
    insert,
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return {
    db,
    websitesTable: "websitesTable",
    serpRecommendationsTable: "serpRecommendationsTable",
    aiRunsTable: "aiRunsTable",
  };
});

vi.mock("@workspace/integrations-anthropic-ai", () => ({
  anthropic: {
    messages: {
      create: async ({ messages }: { messages: { content: string }[] }) => {
        hoisted.prompts.push(messages[0].content);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                recommendations: [
                  {
                    keyword: "golf carts",
                    priority: "high",
                    summary: "s",
                    targetPageUrl: null,
                    suggestedTitle: "t",
                    actionPlan: [],
                  },
                ],
                featuredSnippetOpportunities: [],
                aiOverviewOpportunities: [],
              }),
            },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        };
      },
    },
  },
}));

vi.mock("./serpService", () => ({
  getKeywordRankings: async () => ({
    domain: "example.com",
    entities: [{ domain: "rival.com", isUs: false }],
    rows: [
      {
        keywordId: 1,
        keyword: "golf carts",
        ourPosition: 8,
        gapToBestCompetitor: 5,
        bestCompetitor: { domain: "rival.com", position: 3 },
        positions: { "rival.com": 3 },
        features: {},
      },
    ],
  }),
}));
vi.mock("./sitemapService", () => ({ listWebsitePages: async () => [] }));
vi.mock("./serpStrategyService", () => ({
  getFocusKeywordsMap: async () => hoisted.focusKeywords,
  listDeclines: async () => hoisted.declines,
  listStepCompletions: async () => hoisted.completions,
  listCompetitorNotes: async () => hoisted.competitorNotes,
}));
vi.mock("./aiService", () => ({
  GenerationInProgressError: class extends Error {},
  estimateCostUsd: () => 0,
}));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { generateSerpRecommendations } from "./serpAiService";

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
  hoisted.prompts.length = 0;
  hoisted.focusKeywords = new Map();
  hoisted.declines = [];
  hoisted.completions = [];
  hoisted.competitorNotes = [];
  hoisted.website = { id: 5, domain: "example.com", strategyNotes: "Push used carts." };
});

describe("generateSerpRecommendations contextSummary recording", () => {
  it("recorded counts equal the strategy context built for the prompt", async () => {
    hoisted.focusKeywords = new Map([
      ["https://example.com/a", "kw a"],
      ["https://example.com/b", "kw b"],
      ["https://example.com/c", "kw c"],
    ]);
    hoisted.declines = [makeDecline(1), makeDecline(2)];
    hoisted.completions = [makeCompletion(1)];

    const result = await generateSerpRecommendations(5, "test", true);
    expect(result.cached).toBe(false);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 3,
      declinedPlays: 2,
      completedSteps: 1,
      hasStrategyNotes: true,
    });

    // The same inputs must actually appear in the prompt sent to the model.
    expect(hoisted.prompts).toHaveLength(1);
    const prompt = hoisted.prompts[0];
    expect(prompt).toContain('locked focus keyword: "kw a"');
    expect(prompt).toContain('Keyword: "k 2" | Declined:');
    expect(prompt).toContain("COMPLETED WORK LOG");
    expect(prompt).toContain("Push used carts.");
  });

  it("over-cap lists: recorded counts equal the capped counts the prompt actually contains", async () => {
    // One more than each STRATEGY_LIMITS cap (maxFocusKeywords 100, maxDeclines 30,
    // maxCompletions 40) — the prompt truncates, and the transparency line must
    // report the truncated counts, not the raw store sizes.
    hoisted.focusKeywords = new Map(
      Array.from({ length: 101 }, (_, i) => [`https://example.com/p-${i}`, `kw ${i}`]),
    );
    hoisted.declines = Array.from({ length: 31 }, (_, i) => makeDecline(i));
    hoisted.completions = Array.from({ length: 41 }, (_, i) => makeCompletion(i));

    await generateSerpRecommendations(5, "test", true);

    const prompt = hoisted.prompts[0];
    const count = (needle: string) => prompt.split(needle).length - 1;
    expect(count("locked focus keyword:")).toBe(100);
    expect(count("| Declined:")).toBe(30);
    expect(count("| Done (")).toBe(40);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 100,
      declinedPlays: 30,
      completedSteps: 40,
      hasStrategyNotes: true,
    });
  });

  it("records zeros and a false notes flag when no strategy context exists", async () => {
    hoisted.website = { id: 5, domain: "example.com", strategyNotes: "   " };

    await generateSerpRecommendations(5, "test", true);

    expect(hoisted.insertedRuns).toHaveLength(1);
    expect(hoisted.insertedRuns[0].contextSummary).toEqual({
      focusKeywords: 0,
      declinedPlays: 0,
      completedSteps: 0,
      hasStrategyNotes: false,
    });
    // Blank notes must not leak into the prompt either.
    expect(hoisted.prompts[0]).not.toContain("TEAM STRATEGY NOTES");
  });
});
