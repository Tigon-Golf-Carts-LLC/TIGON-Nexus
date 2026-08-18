// Shared size caps and per-field truncation lengths for the team's Strategy
// Notes data (focus keywords, declined recommendations, completed work, free-
// form notes) fed to BOTH AI generators: the SERP recommendation prompt
// (serpAiService.buildPrompt) and the insights strategy context
// (aiService.buildStrategyContextFromData). Keeping them here guarantees the
// two generators always apply identical constraints — change a limit once and
// both pick it up.
export const STRATEGY_LIMITS = {
  /** Max declined recommendations included. */
  maxDeclines: 30,
  /** Max completed action steps included. */
  maxCompletions: 40,
  /** Max locked focus keywords included. */
  maxFocusKeywords: 100,
  /** Max characters of free-form team strategy notes. */
  maxNotesChars: 4000,
  /** Per-field truncation lengths (characters). */
  focusUrlChars: 300,
  focusKeywordChars: 120,
  declineKeywordChars: 120,
  declinePlayChars: 200,
  declineReasonChars: 300,
  completionKeywordChars: 120,
  completionStepChars: 200,
  /** Max per-competitor strategy notes included. */
  maxCompetitorNotes: 20,
  /** Per-field truncation lengths for competitor notes (characters). */
  competitorDomainChars: 200,
  competitorLabelChars: 80,
  competitorNoteChars: 1000,
  /** Max keywords in the compact full-landscape index sent to the SERP prompt. */
  maxKeywordIndex: 400,
  /** Max previous-batch recommendations replayed to the model for freshness. */
  maxPreviousRecs: 60,
  previousRecPlayChars: 200,
} as const;
