import { describe, it, expect } from "vitest";
import { buildPrompt } from "./serpAiService";
import { STRATEGY_LIMITS } from "./strategyLimits";
import type { listDeclines, listStepCompletions } from "./serpStrategyService";

type Decline = Awaited<ReturnType<typeof listDeclines>>[number];
type Completion = Awaited<ReturnType<typeof listStepCompletions>>[number];

const DOMAIN = "tigongolfcarts.com";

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

function prompt({
  focusKeywords = new Map<string, string>(),
  declines = [] as Decline[],
  completions = [] as Completion[],
  strategyNotes = null as string | null,
} = {}) {
  return buildPrompt(DOMAIN, [], [], focusKeywords, declines, completions, strategyNotes, []);
}

describe("serpAiService buildPrompt strategy blocks", () => {
  it("adds no strategy blocks when all inputs are empty", () => {
    const p = prompt();
    expect(p).not.toContain("FOCUS KEYWORDS");
    expect(p).not.toContain("PREVIOUSLY DECLINED RECOMMENDATIONS");
    expect(p).not.toContain("COMPLETED WORK LOG");
    expect(p).not.toContain("TEAM STRATEGY NOTES");
  });

  it("includes each block when its data is present", () => {
    const p = prompt({
      focusKeywords: new Map([["https://example.com/a", "golf carts"]]),
      declines: [makeDecline(1)],
      completions: [makeCompletion(1)],
      strategyNotes: "Focus on used inventory.",
    });
    expect(p).toContain("FOCUS KEYWORDS — PAGE OWNERSHIP CONSTRAINTS");
    expect(p).toContain('locked focus keyword: "golf carts"');
    expect(p).toContain("PREVIOUSLY DECLINED RECOMMENDATIONS — DO NOT REPEAT THESE PLAYS");
    expect(p).toContain("COMPLETED WORK LOG — DO NOT RE-RECOMMEND THESE STEPS");
    expect(p).toContain("TEAM STRATEGY NOTES — ANALYSIS CONTEXT");
    expect(p).toContain("Focus on used inventory.");
  });

  it("caps focus keywords at the shared limit", () => {
    const map = new Map<string, string>();
    for (let i = 0; i < STRATEGY_LIMITS.maxFocusKeywords + 50; i++)
      map.set(`https://example.com/p-${i}`, `kw ${i}`);
    const p = prompt({ focusKeywords: map });
    const count = (p.match(/locked focus keyword:/g) ?? []).length;
    expect(count).toBe(STRATEGY_LIMITS.maxFocusKeywords);
  });

  it("caps declines at the shared limit", () => {
    const declines = Array.from({ length: STRATEGY_LIMITS.maxDeclines + 15 }, (_, i) =>
      makeDecline(i),
    );
    const p = prompt({ declines });
    const count = (p.match(/\| Declined: /g) ?? []).length;
    expect(count).toBe(STRATEGY_LIMITS.maxDeclines);
  });

  it("caps completions at the shared limit", () => {
    const completions = Array.from({ length: STRATEGY_LIMITS.maxCompletions + 20 }, (_, i) =>
      makeCompletion(i),
    );
    const p = prompt({ completions });
    const count = (p.match(/\| Done \(/g) ?? []).length;
    expect(count).toBe(STRATEGY_LIMITS.maxCompletions);
  });

  it("truncates strategy notes to the shared notes cap", () => {
    const notes = "N".repeat(STRATEGY_LIMITS.maxNotesChars + 2000);
    const p = prompt({ strategyNotes: notes });
    expect(p).toContain("N".repeat(STRATEGY_LIMITS.maxNotesChars));
    expect(p).not.toContain("N".repeat(STRATEGY_LIMITS.maxNotesChars + 1));
  });

  it("truncates long decline reasons, keywords, and titles", () => {
    const p = prompt({
      declines: [
        makeDecline(1, {
          keyword: "K".repeat(300),
          suggestedTitle: "T".repeat(500),
          reason: "R".repeat(800),
        }),
      ],
    });
    expect(p).toContain("K".repeat(STRATEGY_LIMITS.declineKeywordChars));
    expect(p).not.toContain("K".repeat(STRATEGY_LIMITS.declineKeywordChars + 1));
    expect(p).toContain("T".repeat(STRATEGY_LIMITS.declinePlayChars));
    expect(p).not.toContain("T".repeat(STRATEGY_LIMITS.declinePlayChars + 1));
    expect(p).toContain("R".repeat(STRATEGY_LIMITS.declineReasonChars));
    expect(p).not.toContain("R".repeat(STRATEGY_LIMITS.declineReasonChars + 1));
  });

  it("flattens newlines in decline reasons and completion steps", () => {
    const p = prompt({
      declines: [makeDecline(1, { reason: "line1\nline2" })],
      completions: [makeCompletion(1, { stepText: "step1\nstep2" })],
    });
    expect(p).toContain("line1 line2");
    expect(p).toContain("step1 step2");
  });

  it("truncates long focus-keyword URLs and keywords", () => {
    const url = `https://example.com/${"u".repeat(400)}`;
    const p = prompt({ focusKeywords: new Map([[url, "w".repeat(200)]]) });
    expect(p).toContain(url.slice(0, STRATEGY_LIMITS.focusUrlChars));
    expect(p).not.toContain(url.slice(0, STRATEGY_LIMITS.focusUrlChars + 1));
    expect(p).toContain("w".repeat(STRATEGY_LIMITS.focusKeywordChars));
    expect(p).not.toContain("w".repeat(STRATEGY_LIMITS.focusKeywordChars + 1));
  });

  it("truncates long completion step text and keywords", () => {
    const p = prompt({
      completions: [makeCompletion(1, { keyword: "k".repeat(200), stepText: "s".repeat(400) })],
    });
    expect(p).toContain("k".repeat(STRATEGY_LIMITS.completionKeywordChars));
    expect(p).not.toContain("k".repeat(STRATEGY_LIMITS.completionKeywordChars + 1));
    expect(p).toContain("s".repeat(STRATEGY_LIMITS.completionStepChars));
    expect(p).not.toContain("s".repeat(STRATEGY_LIMITS.completionStepChars + 1));
  });
});
