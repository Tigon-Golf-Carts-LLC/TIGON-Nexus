---
name: Technical SEO Health
description: Durable decisions for the seeded technical-SEO layer (CWV, crawl findings, structured data, technical score) and how it folds into healthScore.
---

# Technical SEO Health

A seeded/deterministic technical layer mirroring the SERP feature's generator patterns (hash/seeded-RNG/day-number gens, no live crawling or CrUX).

## Determinism invariant
The crawl/CWV/structured-data **data** generators in the service and in the seed script must produce byte-identical output for the same inputs.
**Why:** the seed primes history and the live crawl appends to it; divergent generators would make seeded vs. crawled rows inconsistent.
**How to apply:** if you touch any generator (page set, finding logic, scoring, CWV values), change it in both places or re-seed.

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
