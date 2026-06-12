---
name: SERP / Share of Voice (Phase 8.1)
description: How Competitors & Share of Voice tracking stays deterministic, and the config-row gotcha that controls which sites get tracked.
---

# SERP / Share of Voice

Per-site priority keywords + named competitor domains drive seeded SERP rank
snapshots and SERP-feature ownership. There are **no live SERP APIs** — every
rank/feature value is generated deterministically.

## Determinism is duplicated in two places — keep them in lockstep
The runtime tracker (`serpService.ts`) and the seed script (`scripts/src/seedPhase8.ts`)
each contain their **own copy** of the same `mulberry32` / `hashString` /
`rankForDate` / `featureOwnerForDate` formulas.

**Why:** the seed backfills history and the cron continues it; if the two formula
copies drift, a freshly-seeded site and a tracked site produce inconsistent rank
series for the same keyword+date.

**How to apply:** any change to the rng, hash, or rank/feature-owner derivation in
one file must be mirrored byte-for-byte in the other. Re-run the seed after such a
change.

## A site is only tracked if it has a config row
`runSerpTracking` selects from `websiteSerpConfigTable` where `enabled=true`, but
`getSerpConfigWithCost` returns implicit defaults (weekly/enabled) even when **no
row exists**. So a site could look "enabled" in the UI yet never be tracked.

**How to apply:** whenever keywords or competitors are added for a site, call
`ensureSerpConfig(websiteId, userId)` (no-op if a row already exists) so the
tracker actually picks it up. The POST keyword/competitor routes already do this.

## Other conventions
- Mutations (keywords/competitors/config/run) are gated by `requireAnalyst`
  (admin|analyst) server-side and also role-gated in the UI.
- Priority-keyword uniqueness is **case-insensitive** (compare lowercased) even
  though the original casing is stored for display.
- Frontend `ShareOfVoice.tsx`: after any keyword/competitor mutation, invalidate
  the SoV, competitor-movements, and serp-features query keys too — not just the
  keyword/competitor/config lists — or the analytics cards/charts go stale.
