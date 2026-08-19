import { describe, it, expect } from "vitest";
import { buildPrompt } from "./serpAiService";
import { STRATEGY_LIMITS } from "./strategyLimits";
import type {
  listDeclines,
  listStepCompletions,
  listCompetitorNotes,
} from "./serpStrategyService";

type Decline = Awaited<ReturnType<typeof listDeclines>>[number];
type Completion = Awaited<ReturnType<typeof listStepCompletions>>[number];
type CompetitorNote = Awaited<ReturnType<typeof listCompetitorNotes>>[number];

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

type KeywordCtx = Parameters<typeof buildPrompt>[1][number];
type KeywordIndexEntry = Parameters<typeof buildPrompt>[2][number];
type PreviousRec = Parameters<typeof buildPrompt>[3][number];

function makeKeyword(kw: string, pos: number | null = null): KeywordCtx {
  return {
    keyword: kw,
    ourPosition: pos,
    bestCompetitor: pos !== null ? { domain: "rival.com", position: Math.max(1, pos - 3) } : null,
    competitors: [],
    serpFeatures: [],
  };
}

function makeIndexEntry(kw: string, pos: number | null = null): KeywordIndexEntry {
  return {
    keyword: kw,
    ourPosition: pos,
    bestCompetitorPosition: pos !== null ? Math.max(1, pos - 3) : null,
  };
}

function prompt({
  keywords = [] as KeywordCtx[],
  keywordIndex = [] as KeywordIndexEntry[],
  previousRecs = [] as PreviousRec[],
  focusKeywords = new Map<string, string>(),
  declines = [] as Decline[],
  completions = [] as Completion[],
  strategyNotes = null as string | null,
  competitorNotes = [] as CompetitorNote[],
} = {}) {
  return buildPrompt(
    DOMAIN,
    keywords,
    keywordIndex,
    previousRecs,
    [],
    focusKeywords,
    declines,
    completions,
    strategyNotes,
    competitorNotes,
  );
}

describe("serpAiService buildPrompt — current year rule", () => {
  it("instructs the model to use the server's current year", () => {
    const currentYear = new Date().getFullYear();
    const p = prompt();

    expect(p).toContain(`TODAY'S YEAR IS ${currentYear}`);
    expect(p).toContain(`must use ${currentYear} whenever it refers to the current year`);
    expect(p).toContain("Never write 2025");
  });
});

// ── FULL KEYWORD INDEX block ──────────────────────────────────────────────────
describe("serpAiService buildPrompt — FULL KEYWORD INDEX block", () => {
  it("omits the dedicated index block when keywordIndex is not longer than the detailed keywords array", () => {
    const kws = [makeKeyword("golf carts", 8), makeKeyword("golf cart rental", 15)];
    const idx = kws.map((k) => makeIndexEntry(k.keyword, k.ourPosition));
    // Same length → no extra landscape coverage → no dedicated index block.
    // Note: the static CONTENT HUBS section references "FULL KEYWORD INDEX" as a phrase;
    // use the unique block-header text to detect the dedicated data block.
    const p = prompt({ keywords: kws, keywordIndex: idx });
    expect(p).not.toContain("FULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE");
  });

  it("includes the block when keywordIndex is longer than the detailed keywords array", () => {
    const kws = [makeKeyword("golf carts", 8)];
    const idx = [makeIndexEntry("golf carts", 8), makeIndexEntry("lithium golf cart battery", null)];
    const p = prompt({ keywords: kws, keywordIndex: idx });
    expect(p).toContain("FULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE");
    expect(p).toContain("lithium golf cart battery");
  });

  it("also includes the block when keywords is empty but keywordIndex is non-empty", () => {
    const idx = [makeIndexEntry("club car", 20)];
    const p = prompt({ keywords: [], keywordIndex: idx });
    expect(p).toContain("FULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE");
    expect(p).toContain("club car");
  });

  it("serializes all index entries so gap/cluster analysis can use them", () => {
    const idx = Array.from({ length: 10 }, (_, i) =>
      makeIndexEntry(`keyword-${i}`, i % 3 === 0 ? null : i + 1),
    );
    // Only one detailed keyword so index is longer → dedicated block appears
    const p = prompt({ keywords: [makeKeyword(idx[0].keyword, 5)], keywordIndex: idx });
    expect(p).toContain("FULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE");
    for (const entry of idx) {
      expect(p).toContain(entry.keyword);
    }
  });

  it("serializes up to STRATEGY_LIMITS.maxKeywordIndex entries without loss", () => {
    const idx = Array.from({ length: STRATEGY_LIMITS.maxKeywordIndex }, (_, i) =>
      makeIndexEntry(`kw-index-${i}`, i % 5 === 0 ? null : i + 1),
    );
    const p = prompt({ keywords: [], keywordIndex: idx });
    expect(p).toContain("FULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE");
    // Spot-check first, middle, and last entries
    expect(p).toContain("kw-index-0");
    expect(p).toContain(`kw-index-${Math.floor(STRATEGY_LIMITS.maxKeywordIndex / 2)}`);
    expect(p).toContain(`kw-index-${STRATEGY_LIMITS.maxKeywordIndex - 1}`);
  });

  it("instructs the model to target any keyword from the index verbatim", () => {
    const idx = [makeIndexEntry("golf carts", 8), makeIndexEntry("extra keyword", null)];
    const p = prompt({ keywords: [makeKeyword("golf carts", 8)], keywordIndex: idx });
    expect(p).toContain('set "keyword" to it exactly as written');
  });
});

// ── PREVIOUS RECOMMENDATION BATCH block ──────────────────────────────────────
describe("serpAiService buildPrompt — PREVIOUS RECOMMENDATION BATCH block", () => {
  it("omits the block when previousRecs is empty", () => {
    const p = prompt({ previousRecs: [] });
    expect(p).not.toContain("PREVIOUS RECOMMENDATION BATCH");
  });

  it("includes the block with the DO NOT REPEAT header when previousRecs is non-empty", () => {
    const recs: PreviousRec[] = [
      {
        keyword: "golf cart rental",
        recommendationType: "ranking",
        targetPageUrl: null,
        play: "Update the rental landing page H1 to target 'golf cart rental near me'",
      },
    ];
    const p = prompt({ previousRecs: recs });
    expect(p).toContain("PREVIOUS RECOMMENDATION BATCH — DO NOT REPEAT");
    expect(p).toContain('"golf cart rental"');
    expect(p).toContain("[ranking]");
    expect(p).toContain("Update the rental landing page H1");
  });

  it("formats each entry as [type] keyword — prior play: …", () => {
    const recs: PreviousRec[] = [
      { keyword: "used golf carts", recommendationType: "featured_snippet", targetPageUrl: null, play: "Add FAQ schema" },
      { keyword: "lithium battery", recommendationType: "ai_overview", targetPageUrl: null, play: "Build E-E-A-T page" },
    ];
    const p = prompt({ previousRecs: recs });
    expect(p).toContain('[featured_snippet] "used golf carts" — prior play: Add FAQ schema');
    expect(p).toContain('[ai_overview] "lithium battery" — prior play: Build E-E-A-T page');
  });

  it("includes all previousRecs entries passed to buildPrompt (slicing is upstream's job)", () => {
    // buildPrompt itself does not apply a cap — the caller (buildSerpContext) does.
    // Verify every entry makes it through.
    const recs: PreviousRec[] = Array.from({ length: 5 }, (_, i) => ({
      keyword: `keyword-${i}`,
      recommendationType: "ranking",
      targetPageUrl: null,
      play: `play ${i}`,
    }));
    const p = prompt({ previousRecs: recs });
    for (const rec of recs) {
      expect(p).toContain(`"${rec.keyword}"`);
      expect(p).toContain(rec.play);
    }
  });

  it("uses the DO NOT REPEAT constraint language to drive fresh generation", () => {
    const recs: PreviousRec[] = [
      { keyword: "golf carts", recommendationType: "ranking", targetPageUrl: null, play: "Rewrite homepage H1" },
    ];
    const p = prompt({ previousRecs: recs });
    // Confirm the anti-repetition language is present so the model knows to diverge.
    expect(p).toContain("MATERIALLY DIFFERENT");
    expect(p).toContain("will be rejected");
  });
});

// ── CONTENT HUBS & CLUSTERS section ──────────────────────────────────────────
describe("serpAiService buildPrompt — CONTENT HUBS & CLUSTERS section", () => {
  it("always includes the CONTENT HUBS & CLUSTERS mandatory analysis section", () => {
    const p = prompt();
    expect(p).toContain("CONTENT HUBS & CLUSTERS — MANDATORY ANALYSIS");
  });

  it("instructs hub/cluster analysis even when keyword index is empty", () => {
    const p = buildPrompt(DOMAIN, [], [], [], [], new Map(), [], [], null, []);
    expect(p).toContain("CONTENT HUBS & CLUSTERS — MANDATORY ANALYSIS");
    expect(p).toContain("topical clusters");
    expect(p).toContain("hub page");
  });

  it("references the FULL KEYWORD INDEX in the cluster section when the index is present", () => {
    const kws = [makeKeyword("golf carts", 8)];
    const idx = [makeIndexEntry("golf carts", 8), makeIndexEntry("club car", 12)];
    const p = prompt({ keywords: kws, keywordIndex: idx });
    // The cluster section explicitly mentions the full keyword index
    expect(p).toContain("FULL KEYWORD INDEX");
    // The hubs section instructs the model to use the full index for grouping
    expect(p).toContain("using the FULL KEYWORD INDEX when provided");
  });
});

// ── Strategy blocks (existing suite) ─────────────────────────────────────────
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

  it("caps competitor notes at the shared limit", () => {
    const notes = Array.from(
      { length: STRATEGY_LIMITS.maxCompetitorNotes + 10 },
      (_, i) => makeCompetitorNote(i),
    );
    const p = prompt({ competitorNotes: notes });
    const count = (p.match(/ {2}Competitor /g) ?? []).length;
    expect(count).toBe(STRATEGY_LIMITS.maxCompetitorNotes);
  });

  it("truncates competitor domain, label, notes, and instructions to the shared limits", () => {
    const p = prompt({
      competitorNotes: [
        makeCompetitorNote(1, {
          domain: "d".repeat(STRATEGY_LIMITS.competitorDomainChars + 100),
          label: "l".repeat(STRATEGY_LIMITS.competitorLabelChars + 100),
          notes: "n".repeat(STRATEGY_LIMITS.competitorNoteChars + 500),
          instructions: "i".repeat(STRATEGY_LIMITS.competitorNoteChars + 500),
        }),
      ],
    });
    expect(p).toContain("d".repeat(STRATEGY_LIMITS.competitorDomainChars));
    expect(p).not.toContain("d".repeat(STRATEGY_LIMITS.competitorDomainChars + 1));
    expect(p).toContain("l".repeat(STRATEGY_LIMITS.competitorLabelChars));
    expect(p).not.toContain("l".repeat(STRATEGY_LIMITS.competitorLabelChars + 1));
    expect(p).toContain("n".repeat(STRATEGY_LIMITS.competitorNoteChars));
    expect(p).not.toContain("n".repeat(STRATEGY_LIMITS.competitorNoteChars + 1));
    expect(p).toContain("i".repeat(STRATEGY_LIMITS.competitorNoteChars));
    expect(p).not.toContain("i".repeat(STRATEGY_LIMITS.competitorNoteChars + 1));
  });
});
