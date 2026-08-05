---
name: Share of Voice (real SERP)
description: How Share of Voice gets real competitor rankings (DataForSEO) vs the deterministic simulator, and the rules that keep aggregation correct.
---

# Share of Voice — real vs simulated SERP

Share of Voice can run on EITHER real Google rankings (DataForSEO) or the deterministic simulator. The DB tables, read aggregations, scoring, cost model, and the seed script's generators are unchanged — only how `trackSite` produces snapshots differs.

## Provider choice & why we don't self-scrape
Real rankings come from **DataForSEO** (Google Organic Live Advanced). We do NOT scrape Google directly.
**Why:** scraping Google violates its ToS and gets the server IP banned; accurate local results need a city-level rotating proxy network that a SERP-data vendor already operates. The user picked DataForSEO (cheapest at scale).
**How to apply:** the only outside dependency is the raw "what ranks now" data; everything else (dashboard, storage, analysis) is ours. Don't attempt a homegrown Google scraper.

## Real path is selected by credentials, not the simulated flag
`trackSite` uses real data when `dataForSeoConfigured()` (DATAFORSEO_LOGIN + DATAFORSEO_PASSWORD set), else the simulator. The hourly cron AND the manual `/serp-tracking/run` route both run when DataForSEO is configured OR the simulated flag is on — keep those two gates in lockstep.
**Why:** a route that still hard-blocks on the simulated flag silently prevents live runs/backfills even with valid creds.

## Never fabricate; honest gaps
On any per-keyword fetch failure the real path SKIPS that keyword (writes nothing) — it never falls back to simulated numbers mid-run. `fetchSerp` returns null on missing creds / HTTP error / non-20000 task status and never throws.
**Why:** same honesty rule as Technical SEO — a partial provider failure must not surface as fake rankings.

## Cost is controlled by data, not a global switch
A site only costs money once it has priority keywords AND an enabled serp_config (sites with zero keywords are skipped). That is the team's "choose what's tracked" control surface — there is no separate per-site cost toggle.
**How to apply:** to expand/limit spend, add/remove priority keywords or toggle the per-site config in the UI, not by flipping global flags.

## Domain normalization keeps aggregation consistent
Snapshots store the RAW entity domain (website/competitor domain as entered); positions are matched by `normalizeDomain` (lowercase, strip protocol/path/www). Feature owners are resolved back to a tracked entity's raw domain when they match one, else stored normalized.
**Why:** read aggregations compare raw `entityDomain`/`ownerDomain`; storing normalized-only would break "us vs competitor" attribution.

## Locality
SERP queries default to nationwide US (location_code 2840, en). There is no per-site geo field yet — express locality in the keyword (e.g. "golf carts phoenix"). Adding per-site location is a future enhancement (schema change).

## Competitor keyword-gap discovery (DataForSEO Labs Ranked Keywords)
Separate from SoV tracking: a manual, per-competitor "Discover keywords" action fetches the competitor's FULL ranked-keyword list (not just our tracked keywords) via DataForSEO Labs Ranked Keywords, so users can find gap keywords they don't track yet.
**Why:** the original Competitor Keyword Breakdown only showed overlap with our own tracked list — it couldn't reveal opportunities we hadn't thought to track.
**How to apply:** manual button trigger only (never automatic/scheduled) since it's a bigger one-shot metered spend per click (task cost + per-result cost, default limit 250 keywords/competitor); always cost-confirm before calling, and write to the same kind of cost ledger pattern as `serp_runs`. Results are upserted per (competitorId, keyword) and flagged `isTracked` against the site's own priority-keyword list so the UI can badge "Tracked" vs "Gap opportunity".

## Priority keywords at 30k scale (Aug 2026)
- List rendering uses a server-paginated endpoint (`GET /priority-keywords`, all query params — deliberately NO path param, to dodge the orval TS2308 params-name collision). Old full-list endpoint kept only for on-demand CSV export.
- Bulk import cap is 10,000/request; express.json limit raised to 5mb to fit it. Bulk dedupe must be case-insensitive AND in-batch (DB unique is case-sensitive).
- Client only holds one 50-row page, so duplicate detection is server-authoritative: single-add 409 is surfaced as a friendly "Already tracked" toast, and promote options are best-effort filtered.
- Page state must clamp when total shrinks (delete last row on last page) or the card strands on an empty page.
