---
name: Paid Channels & Call Tracking (Phase 8.6)
description: Seeded paid-ad (Google/Microsoft Ads) + CallRail call-conversion layer — determinism contract, wasted-spend logic, and connector model.
---

# Paid Channels & Call Tracking

Seeded/deterministic paid-advertising and phone-call-conversion layer. NO live ad APIs — all numbers come from deterministic generators.

## Determinism contract (critical)
- The generator block (`hashString` → `callsForSiteDay`, incl. `AD_ACCOUNTS`, `campaignDefsForSite`, `campaignDailyForDay`, call generators) must produce **identical numbers** in both `artifacts/api-server/src/lib/paidChannelsService.ts` and `scripts/src/seedPhase86.ts`. The runtime ingestion (`runPaidIngestion`) appends today's rows that must match what the seed would have generated for that day.
- **Why:** seed builds 90d history; daily cron (07:15 UTC) + admin Run Ingestion append new days. If the two generators diverge, history and live rows desync.
- **How to apply:** the codebase convention (same as phases 8.3/8.4/8.5) is that `export` keywords and comments may differ between service and seed, but every computational line must be byte-identical. Verify with a normalized diff (strip `//`/`/**`, `export`, collapse whitespace) — it must be empty before shipping any generator change.

## Wasted-spend logic
- `ad_keywords` are SEED-ONLY (not regenerated at ingestion), built from each site's organic top queries so paid terms overlap organic #1 rankings.
- A blended keyword is flagged `wastedSpend` when `organicPosition <= 1.5` AND `paidCost > 0` (paying for clicks on terms already ranked #1 organically).

## Connectors
- `google_ads`, `microsoft_ads`, `callrail` are token-based PlatformDefs with `oauthSupported: false` (API key / developer token entry, no OAuth branch). They route through the Platform Credentials wizard, NOT the OAuth connect flow.

## Surfaces
- `/paid` portfolio page (KPI tiles, accounts + top-campaigns tables, spend trend, CSV export, admin-only Run Ingestion).
- WebsiteDetail: `PaidPerformancePanel` (campaigns + blended keyword footprint) + `CallConversionsCard`.
- 2 read-only MCP tools: `get_paid_performance`, `get_call_conversions` (portfolio or per-site via websiteId/domain).
