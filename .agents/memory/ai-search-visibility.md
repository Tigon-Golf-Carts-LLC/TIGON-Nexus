---
name: AI Search Visibility (Phase 8.4)
description: Durable decisions/invariants for the seeded "AI Search Visibility" layer — score weights, generator parity, and the AI Overview citation reuse choice.
---

# AI Search Visibility

A deterministic/seeded layer measuring how visible Tigon sites are to AI assistants (AI crawler activity by bot, robots.txt/llms.txt audit, AI Overview citations, per-site AI Visibility Score). All data is generated — no live APIs.

## Generator parity (invariant)
- The runtime service and the Phase 8.4 seed each contain the per-bot crawler-activity, robots-audit, and top-pages generators, and they MUST stay byte-identical so reseeding reproduces what the service computes.
- **Why:** any drift makes scores/charts shift after a reseed, breaking the deterministic contract the whole product depends on (same rule as Phase 8.1 SERP and 8.3 Technical SEO).
- **How to apply:** when editing either generator, change both in lockstep. Parity is convention-only (no automated guard yet) — a snapshot parity test would be a good future safeguard.

## AI Overview citations — table-reuse decision
- Citations REUSE `serpFeatureOwnershipTable` rows (feature `ai_overview`); no new citations table was created.
- **Why:** that table already records, per priority keyword, whether an AI Overview appears and who owns it; a second table would duplicate and risk divergence.

## Score model
- `websites.aiVisibilityScore` = 0.45 × crawler coverage (active named bots / 7 × 100) + 0.35 × AI-Overview citation-rate % + 0.20 × robots readiness (100 − 15 per blocked AI bot − 10 if llms.txt missing).
- "Invisible to AI" = zero AI crawler requests in the 7d window.
- 7 named bots count toward coverage; an "other" bucket is excluded from that count.

## Notes
- Additive DDL was applied via `psql` — drizzle interactive `push` gets killed by the harness for additive columns/tables.
- Feeds AI **site-scope** insights only (invisible/blocked bots → declining; missing llms.txt / low citation rate → quick_win/gap).
