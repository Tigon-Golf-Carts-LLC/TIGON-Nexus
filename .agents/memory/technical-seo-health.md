---
name: Technical SEO Health (Phase 8.3)
description: How the seeded technical-SEO layer (CWV, crawl findings, structured data, technical score) is generated and folded into healthScore.
---

# Technical SEO Health

A seeded/deterministic technical layer mirroring the SERP feature's patterns (hashString/mulberry32/dayNumber gens, no live crawling/CrUX).

## Determinism invariant
The generators in `technicalSeoService.ts` and `scripts/src/seedPhase83.ts` must stay **byte-for-byte identical** (same page paths, CWV counts, finding/SD logic, scoring). If you change one, change the other or the seed and live crawl will diverge.

## healthScore is a blend
`websites.healthScore` (previously a never-computed default-50 placeholder) is now computed in `healthService.recomputeHealthScore()` as **50% technicalScore + 50% perf component** derived from existing site metrics, kept int 0-100. Called at the end of each per-site crawl. All consumers (Dashboard, WebsiteDetail, MCP, aiService) read the same int field unchanged.
**Why:** folding technical health into the existing score avoids a new column and keeps every existing reader working.

## technicalScore lives on the config table
Stored on `websiteTechnicalConfigTable` (with lastCrawledAt/lastScoredAt), mirroring how the SERP config row holds lastTrackedAt state. The config table has only `updatedByUserId` (no createdByUserId).

## Run-crawl semantics
The cron tick ("15 */6 * * *") crawls only **due** sites (cadence/isDue). The admin manual POST /technical/run-crawl uses `force: true` → crawls **all enabled** sites (run-now UX). OpenAPI summary reflects the force-all behavior.

## Surfaces
- AI: `buildTechnicalContext(websiteId)` injected into aiService site-scope context + a prompt sentence (site scope only).
- MCP: read-only `get_technical_issues(websiteId|domain)` → `getTechnicalHealth`, audit-logged, @tigongolfcarts.com re-enforced like other tools.
- Portfolio issues search filters domain + pageUrl + detail (keep UI placeholder in sync).
