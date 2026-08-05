import { describe, it, expect } from "vitest";
import { buildPrompt, buildStrategyContextFromData, buildContextSummaryFromData } from "./aiService";
import { STRATEGY_LIMITS } from "./strategyLimits";
import type {
  listPageFocusKeywords,
  listDeclines,
  listStepCompletions,
  listCompetitorNotes,
} from "./serpStrategyService";

type FocusKeyword = Awaited<ReturnType<typeof listPageFocusKeywords>>[number];
type Decline = Awaited<ReturnType<typeof listDeclines>>[number];
type Completion = Awaited<ReturnType<typeof listStepCompletions>>[number];
type CompetitorNote = Awaited<ReturnType<typeof listCompetitorNotes>>[number];

function makeCompetitorNote(
  i: number,
  overrides: Partial<CompetitorNote> = {},
): CompetitorNote {
  return {
    id: i,
    websiteId: 1,
    domain: `competitor-${i}.com`,
    label: `Label ${i}`,
    notes: `notes ${i}`,
    instructions: `instructions ${i}`,
    updatedAt: new Date("2026-08-01T00:00:00Z"),
    ...overrides,
  } as CompetitorNote;
}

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

  it("truncates teamNotes to the shared notes cap and trims whitespace", () => {
    const ctx = buildStrategyContextFromData(
      `  ${"N".repeat(STRATEGY_LIMITS.maxNotesChars + 2000)}  `,
      [],
      [],
      [],
    ) as Record<string, any>;
    expect(ctx.teamNotes).toHaveLength(STRATEGY_LIMITS.maxNotesChars);
  });

  it("caps focus keywords, declines, and completions at the shared limits", () => {
    const ctx = buildStrategyContextFromData(
      null,
      Array.from({ length: STRATEGY_LIMITS.maxFocusKeywords + 50 }, (_, i) => makeFocus(i)),
      Array.from({ length: STRATEGY_LIMITS.maxDeclines + 15 }, (_, i) => makeDecline(i)),
      Array.from({ length: STRATEGY_LIMITS.maxCompletions + 20 }, (_, i) => makeCompletion(i)),
    ) as Record<string, any>;
    expect(ctx.focusKeywords).toHaveLength(STRATEGY_LIMITS.maxFocusKeywords);
    expect(ctx.declinedRecommendations).toHaveLength(STRATEGY_LIMITS.maxDeclines);
    expect(ctx.completedWork).toHaveLength(STRATEGY_LIMITS.maxCompletions);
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
    expect(ctx.focusKeywords[0].url).toHaveLength(STRATEGY_LIMITS.focusUrlChars);
    expect(ctx.focusKeywords[0].focusKeyword).toHaveLength(STRATEGY_LIMITS.focusKeywordChars);
    expect(ctx.declinedRecommendations[0].keyword).toHaveLength(STRATEGY_LIMITS.declineKeywordChars);
    expect(ctx.declinedRecommendations[0].declinedPlay).toHaveLength(STRATEGY_LIMITS.declinePlayChars);
    expect(ctx.declinedRecommendations[0].reason).toHaveLength(STRATEGY_LIMITS.declineReasonChars);
    expect(ctx.completedWork[0].keyword).toHaveLength(STRATEGY_LIMITS.completionKeywordChars);
    expect(ctx.completedWork[0].step).toHaveLength(STRATEGY_LIMITS.completionStepChars);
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

  it("caps competitor notes at the shared limit", () => {
    const ctx = buildStrategyContextFromData(
      null,
      [],
      [],
      [],
      Array.from(
        { length: STRATEGY_LIMITS.maxCompetitorNotes + 10 },
        (_, i) => makeCompetitorNote(i),
      ),
    ) as Record<string, any>;
    expect(ctx.competitorNotes).toHaveLength(STRATEGY_LIMITS.maxCompetitorNotes);
  });

  it("truncates competitor domain, label, notes, and instructions to the shared limits", () => {
    const ctx = buildStrategyContextFromData(
      null,
      [],
      [],
      [],
      [
        makeCompetitorNote(1, {
          domain: "d".repeat(STRATEGY_LIMITS.competitorDomainChars + 100),
          label: "l".repeat(STRATEGY_LIMITS.competitorLabelChars + 100),
          notes: "n".repeat(STRATEGY_LIMITS.competitorNoteChars + 500),
          instructions: "i".repeat(STRATEGY_LIMITS.competitorNoteChars + 500),
        }),
      ],
    ) as Record<string, any>;
    expect(ctx.competitorNotes[0].domain).toHaveLength(STRATEGY_LIMITS.competitorDomainChars);
    expect(ctx.competitorNotes[0].label).toHaveLength(STRATEGY_LIMITS.competitorLabelChars);
    expect(ctx.competitorNotes[0].notes).toHaveLength(STRATEGY_LIMITS.competitorNoteChars);
    expect(ctx.competitorNotes[0].instructions).toHaveLength(
      STRATEGY_LIMITS.competitorNoteChars,
    );
  });
});

describe("buildContextSummaryFromData", () => {
  it("caps recorded counts at the STRATEGY_LIMITS actually sent to the model", () => {
    const focus = Array.from({ length: STRATEGY_LIMITS.maxFocusKeywords + 50 }, (_, i) => makeFocus(i));
    const declines = Array.from({ length: STRATEGY_LIMITS.maxDeclines + 15 }, (_, i) => makeDecline(i));
    const completions = Array.from({ length: STRATEGY_LIMITS.maxCompletions + 20 }, (_, i) =>
      makeCompletion(i),
    );
    const summary = buildContextSummaryFromData("notes", focus, declines, completions);
    expect(summary).toEqual({
      focusKeywords: STRATEGY_LIMITS.maxFocusKeywords,
      declinedPlays: STRATEGY_LIMITS.maxDeclines,
      completedSteps: STRATEGY_LIMITS.maxCompletions,
      hasStrategyNotes: true,
    });
  });

  it("records exact counts when under the caps and detects absent notes", () => {
    const summary = buildContextSummaryFromData("   ", [makeFocus(1)], [], [makeCompletion(1), makeCompletion(2)]);
    expect(summary).toEqual({
      focusKeywords: 1,
      declinedPlays: 0,
      completedSteps: 2,
      hasStrategyNotes: false,
    });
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
