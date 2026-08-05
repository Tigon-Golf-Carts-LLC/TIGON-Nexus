import { describe, it, expect } from "vitest";
import { buildPrompt, buildStrategyContextFromData } from "./aiService";
import type {
  listPageFocusKeywords,
  listDeclines,
  listStepCompletions,
} from "./serpStrategyService";

type FocusKeyword = Awaited<ReturnType<typeof listPageFocusKeywords>>[number];
type Decline = Awaited<ReturnType<typeof listDeclines>>[number];
type Completion = Awaited<ReturnType<typeof listStepCompletions>>[number];

function makeFocus(i: number, overrides: Partial<FocusKeyword> = {}): FocusKeyword {
  return {
    id: i,
    websiteId: 1,
    url: `https://example.com/p-${i}`,
    focusKeyword: `kw ${i}`,
    source: "manual",
    setByUserId: null,
    updatedAt: new Date("2026-08-01T00:00:00Z"),
    ...overrides,
  } as FocusKeyword;
}

function makeDecline(i: number, overrides: Partial<Decline> = {}): Decline {
  return {
    id: i,
    websiteId: 1,
    keyword: `keyword ${i}`,
    targetPageUrl: `https://example.com/page-${i}`,
    suggestedTitle: `Suggested title ${i}`,
    summary: null,
    reason: `reason ${i}`,
    declinedBy: null,
    declinedAt: new Date("2026-08-01T00:00:00Z"),
    ...overrides,
  } as Decline;
}

function makeCompletion(i: number, overrides: Partial<Completion> = {}): Completion {
  return {
    id: i,
    websiteId: 1,
    recommendationId: null,
    keyword: `keyword ${i}`,
    stepText: `step text ${i}`,
    actionType: "update",
    completedBy: null,
    completedAt: new Date("2026-08-01T00:00:00Z"),
    ...overrides,
  } as Completion;
}

describe("buildStrategyContextFromData", () => {
  it("returns null when there is no strategy data at all", () => {
    expect(buildStrategyContextFromData(null, [], [], [])).toBeNull();
    expect(buildStrategyContextFromData("   ", [], [], [])).toBeNull();
  });

  it("omits teamNotes when notes are empty but other data exists", () => {
    const ctx = buildStrategyContextFromData(null, [makeFocus(1)], [], []);
    expect(ctx).not.toBeNull();
    expect(ctx).not.toHaveProperty("teamNotes");
  });

  it("includes all sections when data is present", () => {
    const ctx = buildStrategyContextFromData(
      "Prioritize used carts.",
      [makeFocus(1)],
      [makeDecline(1)],
      [makeCompletion(1)],
    ) as Record<string, any>;
    expect(ctx.teamNotes).toBe("Prioritize used carts.");
    expect(ctx.focusKeywords).toHaveLength(1);
    expect(ctx.declinedRecommendations[0]).toMatchObject({
      keyword: "keyword 1",
      declinedPlay: "Suggested title 1",
      reason: "reason 1",
      date: "2026-08-01",
    });
    expect(ctx.completedWork[0]).toMatchObject({
      keyword: "keyword 1",
      step: "step text 1",
      actionType: "update",
      date: "2026-08-01",
    });
  });

  it("truncates teamNotes to 4000 chars and trims whitespace", () => {
    const ctx = buildStrategyContextFromData(`  ${"N".repeat(6000)}  `, [], [], []) as Record<
      string,
      any
    >;
    expect(ctx.teamNotes).toHaveLength(4000);
  });

  it("caps focus keywords at 100, declines at 30, completions at 40", () => {
    const ctx = buildStrategyContextFromData(
      null,
      Array.from({ length: 150 }, (_, i) => makeFocus(i)),
      Array.from({ length: 45 }, (_, i) => makeDecline(i)),
      Array.from({ length: 60 }, (_, i) => makeCompletion(i)),
    ) as Record<string, any>;
    expect(ctx.focusKeywords).toHaveLength(100);
    expect(ctx.declinedRecommendations).toHaveLength(30);
    expect(ctx.completedWork).toHaveLength(40);
  });

  it("truncates long user-entered fields", () => {
    const ctx = buildStrategyContextFromData(
      null,
      [makeFocus(1, { url: `https://x.com/${"u".repeat(400)}`, focusKeyword: "k".repeat(300) })],
      [
        makeDecline(1, {
          keyword: "K".repeat(300),
          suggestedTitle: "T".repeat(500),
          reason: "R".repeat(800),
        }),
      ],
      [makeCompletion(1, { keyword: "c".repeat(300), stepText: "s".repeat(500) })],
    ) as Record<string, any>;
    expect(ctx.focusKeywords[0].url).toHaveLength(300);
    expect(ctx.focusKeywords[0].focusKeyword).toHaveLength(120);
    expect(ctx.declinedRecommendations[0].keyword).toHaveLength(120);
    expect(ctx.declinedRecommendations[0].declinedPlay).toHaveLength(200);
    expect(ctx.declinedRecommendations[0].reason).toHaveLength(300);
    expect(ctx.completedWork[0].keyword).toHaveLength(120);
    expect(ctx.completedWork[0].step).toHaveLength(200);
  });

  it("flattens newlines in decline reasons and completion steps", () => {
    const ctx = buildStrategyContextFromData(
      null,
      [],
      [makeDecline(1, { reason: "line1\nline2" })],
      [makeCompletion(1, { stepText: "step1\nstep2" })],
    ) as Record<string, any>;
    expect(ctx.declinedRecommendations[0].reason).toBe("line1 line2");
    expect(ctx.completedWork[0].step).toBe("step1 step2");
  });

  it("falls back through suggestedTitle → targetPageUrl → 'general recommendation' for declinedPlay", () => {
    const ctx = buildStrategyContextFromData(
      null,
      [],
      [
        makeDecline(1, { suggestedTitle: null }),
        makeDecline(2, { suggestedTitle: null, targetPageUrl: null }),
      ],
      [],
    ) as Record<string, any>;
    expect(ctx.declinedRecommendations[0].declinedPlay).toBe("https://example.com/page-1");
    expect(ctx.declinedRecommendations[1].declinedPlay).toBe("general recommendation");
  });
});

describe("aiService buildPrompt strategy instructions", () => {
  it("site-scope prompt includes the strategy-constraints instruction", () => {
    const p = buildPrompt("site", { site: { domain: "x.com" } });
    expect(p).toContain('When the data includes a "strategy" object');
    expect(p).toContain("never repeat a declined play");
  });

  it("portfolio-scope prompt contains no strategy instruction block", () => {
    const p = buildPrompt("portfolio", { totals: {} });
    expect(p).not.toContain('"strategy" object');
    expect(p).not.toContain("Strategy Notes");
  });
});
