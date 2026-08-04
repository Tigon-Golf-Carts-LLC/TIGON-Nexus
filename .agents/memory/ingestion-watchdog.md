---
name: Ingestion watchdog
description: Invariants for the ingestion-stalled alerting (zero-work runs + stale metrics)
---

- Zero-work detection must compare against *due* work (sites due this pass, connections present), not merely "sites exist" — crawler/SERP cadences make most passes legitimately 0-due, so the naive check false-positives constantly.
- Every ingestion loop needs per-site try/catch; otherwise one throw aborts the run before the watchdog check and the outage stays silent.
- Stale-metrics thresholds must add the source's reporting lag (GSC ingests 3 days behind by design) on top of the allowed staleness, or every healthy site alerts daily.
- Dedupe keys deliberately omit the date so an open alert isn't duplicated each pass; resolving it re-arms detection.
- Postgres enum additions can't go through drizzle-kit push non-interactively (TTY prompt); the API server runs an idempotent `ALTER TYPE ... ADD VALUE IF NOT EXISTS` self-migration at startup so prod stays in sync — reuse that pattern for future enum values.

**Why:** scheduled jobs once reported "completed" with 0 work for over a day and nobody was told.
