---
name: SERP AI recommendations freshness
description: Why "Recommendations to Outrank" repeated between runs and the guards that keep batches fresh.
---

## Repeats were caused by output truncation, not caching
Every prod run's `output_tokens` equaled MAX_TOKENS exactly — the model tried to cover all detailed keywords, JSON truncated mid-array, and the salvage parser kept only the model's leading (most predictable) plays, so every batch looked the same. **Diagnose by checking `ai_runs.output_tokens == max_tokens` in prod before blaming prompts or caches.**

## Guards now in place (keep them in lockstep)
- Prompt hard cap: at most 15 main recommendations + 5 per opportunity array, so the JSON always completes.
- Prompt replays the previous batch as a do-not-repeat list and sends a FULL KEYWORD INDEX (all tracked keywords, EXACT text — never truncate keyword text, the insert filter matches it verbatim).
- Deterministic post-parse dedupe drops plays matching the previous batch on (keyword, type, effective target URL). It must run BEFORE `enforceUrlH1Lock` (or a dropped repeat can strip the title play from a fresh survivor) and must compare the URL the same way `buildRow` persists it (null unless in the page inventory). Skipped if it would empty the batch.

**Why:** user-visible complaint was "same output every regenerate even after checking everything off"; the prompt-level instruction alone didn't help because truncation happened before the model's later, fresher entries were emitted.
