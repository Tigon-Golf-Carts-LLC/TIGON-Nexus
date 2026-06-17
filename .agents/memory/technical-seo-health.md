---
name: Technical SEO Health
description: Durable decisions for the technical-SEO layer (real CWV, crawl findings, structured data, technical score) and how it folds into healthScore.
---

# Technical SEO Health

A **real-ingestion** technical layer: Core Web Vitals come from Google PageSpeed Insights / CrUX, crawl findings + structured-data validation come from a live BFS crawler (fetch + cheerio). The DB tables, scoring, read aggregations, config helpers, and pacing/orchestration are unchanged from the earlier seeded version — only the data-generation internals were swapped to real measurements.

## Real ingestion is NOT gated by the simulated-data flag
The technical crawl (both the 6h cron and the admin manual trigger) must run regardless of `ENABLE_SIMULATED_DATA`, unlike the fabricated generators (SERP, uptime, paid, reviews, AI-visibility, attribution) which stay gated.
**Why:** technical SEO is now live data; gating it behind the simulated flag would silently disable real collection. The featureFlags contract explicitly says real ingestion is always on.
**How to apply:** never re-add a `simulatedDataEnabled()` guard to technical crawl paths. The seed script still has its own generator copies for priming demo history — leave those intact.

## Never fabricate CWV / findings
PageSpeed (`measureCwv`) returns `null` on missing/blocked key, 403 (`API_KEY_SERVICE_BLOCKED`), or any failure — it never invents numbers; the crawl still records findings/structured-data without CWV. The crawler (`crawlSiteReal`) never throws. Trend aggregation skips dates with no mobile sample rather than emitting zeros.
**Why:** the whole point of the migration is honest measurements; a partial PSI failure must not surface as a fake "0ms / 0% pass" data point.
**Requires:** the user's Google Cloud project must have the **PageSpeed Insights API enabled** for the key, or CWV silently stays empty (crawl findings still work).

## Multiple PSI keys: load-spread + failover
`measureCwv` reads every configured key — `GOOGLE_PAGESPEED_API_KEY` plus numbered `GOOGLE_PAGESPEED_API_KEY_2..10` — de-dupes them, rotates the starting key per call to spread load across the user's several Google accounts, and fails over to the next key only on **403/429** (quota/permission). Any other non-OK status returns null without burning other keys' quota.
**Why:** 400+ sites × mobile/desktop can exhaust one account's daily PSI quota, and the user runs multiple Google accounts feeding the system.
**How to apply:** each key needs the PageSpeed Insights API enabled in ITS OWN Google Cloud project — a new key defaults to `API_KEY_SERVICE_BLOCKED` (403) until enabled. `pageSpeedKeyCount()` reports how many are configured.

## Crawler safety (SSRF) + redirect detection
The crawler issues server-side requests to externally-supplied domains, so every outbound request (page GET per redirect hop + HEAD checks) is host-validated against private/loopback/link-local IPs (incl. 169.254.169.254 metadata). Redirect-chain detection requires manual redirect following (`redirect:"manual"`) to count hops — `redirect:"follow"` collapses to a final 200 and never detects chains.
**Why:** SSRF defense-in-depth; and a follow-mode fetch makes the redirect_chain finding type silently dead.

## healthScore is a blend, not a placeholder
`websites.healthScore` (previously a never-computed default) is computed as **50% technicalScore + 50% perf component** (derived from existing site metrics), kept an int 0–100.
**Why:** folding technical health into the existing int column avoids a new column and keeps every existing reader (dashboard/detail/MCP/AI) working unchanged.
**How to apply:** recompute it at the end of each per-site crawl; never widen the type or range.

## Crawl coverage must include sites with no config row
The crawl iterates **every website** and lazily creates a default (enabled) config, rather than selecting only existing config rows.
**Why:** a new site with no config row would otherwise never be crawled or scored, silently dropping coverage.

## crawlRatePerMin is enforced, not just stored
The crawl applies a real per-page delay derived from `crawlRatePerMin`, so a lower rate genuinely makes a crawl slower. Because a fleet crawl can therefore span minutes, the manual admin trigger runs in the **background** and the route returns a planned-count 202 immediately (cron run is naturally background).
**Why:** a config knob that does nothing is a correctness gap; awaiting a paced full-fleet crawl would also exceed HTTP/proxy timeouts.

## Cadence
Cron crawls only **due** sites (weekly per-site). The admin manual trigger forces all enabled sites.
