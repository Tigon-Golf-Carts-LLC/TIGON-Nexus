vi.mock("./nexusSkills", () => ({ assignedSkillInstructions: vi.fn(async () => ({ ids: [], content: "" })) }));
/**
 * serpAiService.indexKeyword.test.ts
 *
 * Proves two things:
 *
 * 1. A recommendation the AI returns for a keyword that only appears in the
 *    FULL KEYWORD INDEX (rank 41+, outside the detailed top-MAX_KEYWORDS rows)
 *    still passes the `ctxByKeyword.has` insert filter and is persisted with
 *    the correct ourPosition / bestCompetitor snapshot from the full map.
 *
 * 2. A second generation run receives the first run's persisted recommendations
 *    as the PREVIOUS RECOMMENDATION BATCH in the prompt, and the persisted
 *    output of the second run is distinct from the first (proving the anti-
 *    repetition loop actually works end-to-end).
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

// ── Hoisted shared state ──────────────────────────────────────────────────────
const hoisted = vi.hoisted(() => ({
  // Ranking rows returned by getKeywordRankings — tests mutate this.
  rankingRows: [] as Array<{
    keywordId: number;
    keyword: string;
    ourPosition: number | null;
    gapToBestCompetitor: number | null;
    bestCompetitor: { domain: string; position: number } | null;
    positions: Record<string, number>;
    features: Record<string, string | null>;
  }>,
  // What db.select().from(serpRecommendationsTable)... resolves to.
  // Simulates the persisted state between runs.
  existingRecs: [] as Array<{
    id: number;
    keyword: string;
    recommendationType: string;
    suggestedTitle: string | null;
    summary: string | null;
    priority: string;
  }>,
  // Captured inserts into each table.
  insertedRecs: [] as Record<string, unknown>[],
  insertedRuns: [] as Record<string, unknown>[],
  // Prompts sent to Anthropic — one entry per generateSerpRecommendations call.
  capturedPrompts: [] as string[],
  // Counter controlling which AI response to return (incremented per call).
  aiCallIndex: 0,
  // Responses the AI "returns" — indexed by aiCallIndex.
  aiResponses: [] as Array<{
    keyword: string;
    play: string;
  }>,
}));

// ── Module mocks ─────────────────────────────────────────────────────────────
vi.mock("drizzle-orm", () => ({
  eq: () => ({ op: "eq" }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  gte: () => ({ op: "gte" }),
  desc: () => ({ op: "desc" }),
}));

vi.mock("@workspace/db", () => {
  const insert = (table: unknown) => ({
    values: (v: Record<string, unknown> | Record<string, unknown>[]) => ({
      returning: async () => {
        const rows = Array.isArray(v) ? v : [v];
        const rowsWithIds = rows.map((r, i) => ({ id: i + 1, createdAt: new Date(), ...r }));
        if (table === "aiRunsTable") {
          hoisted.insertedRuns.push(...rows);
        }
        if (table === "serpRecommendationsTable") {
          hoisted.insertedRecs.push(...rows);
          // Mirror into existingRecs so the next call to select() sees them.
          hoisted.existingRecs.push(
            ...rows.map((r, i) => ({
              id: i + 1,
              keyword: r.keyword as string,
              recommendationType: r.recommendationType as string,
              suggestedTitle: (r.suggestedTitle as string | null) ?? null,
              summary: (r.summary as string | null) ?? null,
              priority: (r.priority as string) ?? "medium",
            })),
          );
        }
        return rowsWithIds;
      },
    }),
  });

  const tx = {
    insert,
    // delete() clears existingRecs so the next run starts fresh (mimics the
    // real DELETE FROM serp_recommendations WHERE website_id = ?).
    delete: (_table: unknown) => ({
      where: async () => {
        hoisted.existingRecs.length = 0;
      },
    }),
  };

  const db = {
    query: {
      aiRunsTable: { findFirst: async () => undefined },
      websitesTable: {
        findFirst: async () => ({
          id: 7,
          domain: "tigongolfcarts.com",
          strategyNotes: null,
        }),
      },
    },
    // select() is used by listSerpRecommendations — return the current persisted state.
    select: () => {
      const builder: Record<string, unknown> = {};
      for (const m of ["from", "where", "orderBy", "limit"]) {
        builder[m] = () => builder;
      }
      builder.then = (resolve: (rows: unknown[]) => unknown) =>
        resolve([...hoisted.existingRecs]);
      return builder;
    },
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
      create: async ({ messages }: { messages: Array<{ content: string }> }) => {
        hoisted.capturedPrompts.push(messages[0].content);
        const resp = hoisted.aiResponses[hoisted.aiCallIndex] ?? {
          keyword: "golf carts for sale",
          play: "Default play",
        };
        hoisted.aiCallIndex++;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                recommendations: [
                  {
                    keyword: resp.keyword,
                    priority: "high",
                    summary: resp.play,
                    targetPageUrl: null,
                    suggestedTitle: resp.play,
                    actionPlan: [
                      {
                        actionType: "create",
                        step: "Create a new page",
                        detail: "Details here",
                        expectedImpact: "Top 10",
                      },
                    ],
                  },
                ],
                featuredSnippetOpportunities: [],
                aiOverviewOpportunities: [],
              }),
            },
          ],
          usage: { input_tokens: 50, output_tokens: 30 },
        };
      },
    },
  },
}));

vi.mock("./serpService", () => ({
  getKeywordRankings: async () => ({
    domain: "tigongolfcarts.com",
    entities: [{ domain: "rival.com", isUs: false }],
    rows: hoisted.rankingRows,
  }),
}));

vi.mock("./sitemapService", () => ({ listWebsitePages: async () => [] }));

vi.mock("./serpStrategyService", () => ({
  getFocusKeywordsMap: async () => new Map<string, string>(),
  listDeclines: async () => [],
  listStepCompletions: async () => [],
  listCompetitorNotes: async () => [],
}));

vi.mock("./aiService", () => ({
  GenerationInProgressError: class extends Error {},
  estimateCostUsd: () => 0.001,
}));

vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { generateSerpRecommendations } from "./serpAiService";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRow(
  id: number,
  keyword: string,
  ourPosition: number | null,
  bestPos: number | null,
  gap: number | null,
) {
  return {
    keywordId: id,
    keyword,
    ourPosition,
    gapToBestCompetitor: gap,
    bestCompetitor: bestPos !== null ? { domain: "rival.com", position: bestPos } : null,
    // Always a clean Record<string, number> — no optional properties.
    positions: bestPos !== null ? ({ "rival.com": bestPos } as Record<string, number>) : ({} as Record<string, number>),
    features: {} as Record<string, string | null>,
  };
}

beforeEach(() => {
  hoisted.rankingRows.length = 0;
  hoisted.existingRecs.length = 0;
  hoisted.insertedRecs.length = 0;
  hoisted.insertedRuns.length = 0;
  hoisted.capturedPrompts.length = 0;
  hoisted.aiCallIndex = 0;
  hoisted.aiResponses = [];
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("generateSerpRecommendations — index-only keyword persistence", () => {
  it("persists a recommendation for an index-only keyword with correct ourPosition and bestCompetitor", async () => {
    const INDEX_ONLY_ID = 41;
    const INDEX_ONLY_KEYWORD = "lithium battery golf cart upgrade";
    const INDEX_ONLY_OUR_POS = null;
    const INDEX_ONLY_BEST_POS = 4;

    // 40 detailed rows (large gap → sort to top).
    for (let i = 0; i < 40; i++) {
      hoisted.rankingRows.push(makeRow(i + 1, `detailed-keyword-${i}`, i + 5, i + 1, 50 - i));
    }
    // Index-only row has a lower gap → sorts after position 40.
    hoisted.rankingRows.push(makeRow(INDEX_ONLY_ID, INDEX_ONLY_KEYWORD, INDEX_ONLY_OUR_POS, INDEX_ONLY_BEST_POS, 0));

    hoisted.aiResponses = [{ keyword: INDEX_ONLY_KEYWORD, play: "Create a lithium-battery pillar page" }];

    const result = await generateSerpRecommendations(7, "test", true);
    expect(result.cached).toBe(false);

    // The recommendation must have been inserted (ctxByKeyword.has passes for all rows).
    expect(hoisted.insertedRecs).toHaveLength(1);
    const rec = hoisted.insertedRecs[0];
    expect(rec.keyword).toBe(INDEX_ONLY_KEYWORD);
    // Snapshot from ctxByKeyword (covers ALL rows, not just the detailed top-40).
    expect(rec.ourPosition).toBe(INDEX_ONLY_OUR_POS);
    expect(rec.targetCompetitorDomain).toBe("rival.com");
    expect(rec.targetCompetitorPosition).toBe(INDEX_ONLY_BEST_POS);
    // keywordId resolved from keywordIdByText (also built from all rows).
    expect(rec.keywordId).toBe(INDEX_ONLY_ID);
    expect(rec.recommendationType).toBe("ranking");
  });

  it("filters out a recommendation whose keyword is not in any tracked row", async () => {
    hoisted.rankingRows.push(makeRow(1, "golf carts", 8, 3, 5));
    hoisted.aiResponses = [{ keyword: "totally fabricated keyword XYZ", play: "Some play" }];

    const result = await generateSerpRecommendations(7, "test", true);
    expect(result.cached).toBe(false);
    expect(hoisted.insertedRecs).toHaveLength(0);
  });

  it("persists a top-40 detailed keyword recommendation with correct snapshot", async () => {
    const DETAILED_KEYWORD = "golf carts for sale";
    hoisted.rankingRows.push(makeRow(1, DETAILED_KEYWORD, 7, 2, 5));
    hoisted.aiResponses = [{ keyword: DETAILED_KEYWORD, play: "Update the for-sale page" }];

    await generateSerpRecommendations(7, "test", true);

    expect(hoisted.insertedRecs).toHaveLength(1);
    const rec = hoisted.insertedRecs[0];
    expect(rec.keyword).toBe(DETAILED_KEYWORD);
    expect(rec.ourPosition).toBe(7);
    expect(rec.targetCompetitorDomain).toBe("rival.com");
    expect(rec.targetCompetitorPosition).toBe(2);
    expect(rec.keywordId).toBe(1);
  });
});

describe("generateSerpRecommendations — two-run freshness: prior batch reaches the prompt", () => {
  /**
   * Core two-run test:
   *
   * Run 1 → AI returns rec for "golf carts for sale" → persisted.
   * Run 2 → listSerpRecommendations returns that persisted rec → buildSerpContext
   *          maps it into previousRecs → buildPrompt includes PREVIOUS RECOMMENDATION
   *          BATCH block with the run-1 keyword and play → AI (different response)
   *          returns rec for "electric golf cart conversion" → persisted.
   *
   * Asserts that (a) the run-2 prompt contains the prior batch, and (b) the
   * run-2 inserted rec is distinct from run-1.
   */
  it("second run receives first run's recs in the prompt and produces distinct output", async () => {
    const RUN1_KEYWORD = "golf carts for sale";
    const RUN1_PLAY = "Optimize the for-sale landing page title and H1";
    const RUN2_KEYWORD = "electric golf cart conversion";
    const RUN2_PLAY = "Create a dedicated electric-conversion guide page";

    // Both runs see the same single tracked keyword (it exists in ctxByKeyword).
    // We also need RUN2_KEYWORD to be tracked so the run-2 rec passes the filter.
    hoisted.rankingRows.push(makeRow(1, RUN1_KEYWORD, 8, 3, 10));
    hoisted.rankingRows.push(makeRow(2, RUN2_KEYWORD, null, 5, 0));

    hoisted.aiResponses = [
      { keyword: RUN1_KEYWORD, play: RUN1_PLAY },
      { keyword: RUN2_KEYWORD, play: RUN2_PLAY },
    ];

    // ── Run 1 ────────────────────────────────────────────────────────────────
    const result1 = await generateSerpRecommendations(7, "test", true);
    expect(result1.cached).toBe(false);

    // Run 1 prompt must NOT have a PREVIOUS RECOMMENDATION BATCH (no prior recs).
    expect(hoisted.capturedPrompts).toHaveLength(1);
    expect(hoisted.capturedPrompts[0]).not.toContain("PREVIOUS RECOMMENDATION BATCH");

    // Run 1 inserted exactly one rec.
    expect(hoisted.insertedRecs).toHaveLength(1);
    expect(hoisted.insertedRecs[0].keyword).toBe(RUN1_KEYWORD);

    // existingRecs is now populated (simulates the DB state after run 1).
    expect(hoisted.existingRecs).toHaveLength(1);
    expect(hoisted.existingRecs[0].keyword).toBe(RUN1_KEYWORD);

    // ── Run 2 ────────────────────────────────────────────────────────────────
    const result2 = await generateSerpRecommendations(7, "test", true);
    expect(result2.cached).toBe(false);

    expect(hoisted.capturedPrompts).toHaveLength(2);
    const prompt2 = hoisted.capturedPrompts[1];

    // The prior batch must appear in run 2's prompt.
    expect(prompt2).toContain("PREVIOUS RECOMMENDATION BATCH — DO NOT REPEAT");
    expect(prompt2).toContain(`"${RUN1_KEYWORD}"`);
    expect(prompt2).toContain(RUN1_PLAY.slice(0, 50)); // at least the first 50 chars of the play

    // Run 2's inserted rec must be distinct from run 1 (different keyword).
    expect(hoisted.insertedRecs).toHaveLength(2);
    const rec2 = hoisted.insertedRecs[1];
    expect(rec2.keyword).toBe(RUN2_KEYWORD);
    expect(rec2.keyword).not.toBe(RUN1_KEYWORD);

    // existingRecs reflects the run-2 batch (delete + insert).
    expect(hoisted.existingRecs).toHaveLength(1);
    expect(hoisted.existingRecs[0].keyword).toBe(RUN2_KEYWORD);
  });

  it("second run with no prior recs sends no PREVIOUS RECOMMENDATION BATCH block", async () => {
    hoisted.rankingRows.push(makeRow(1, "golf carts", 8, 3, 5));
    hoisted.aiResponses = [{ keyword: "golf carts", play: "Update the homepage" }];

    // No pre-existing recs → existingRecs stays empty.
    await generateSerpRecommendations(7, "test", true);

    expect(hoisted.capturedPrompts).toHaveLength(1);
    expect(hoisted.capturedPrompts[0]).not.toContain("PREVIOUS RECOMMENDATION BATCH");
  });
});
