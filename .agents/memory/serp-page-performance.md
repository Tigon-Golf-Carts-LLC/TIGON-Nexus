---
name: SERP endpoint performance
description: Why share-of-voice/keyword-rankings/movements endpoints must aggregate in SQL, and the compression middleware caveat
---

# SERP endpoint performance

Rule: SERP read endpoints (share-of-voice, keyword-rankings, competitor-movements) must never load a site's full `serp_rank_snapshots` history into Node. Aggregate/limit in SQL: group-by for SoV trend, `max(snapshot_date)` + single-date fetch for rankings, distinct dates + two-date fetch for movements.

**Why:** History grows without bound (66k+ rows at 18k keywords in Aug 2026); loading it all made the page take ~4s per endpoint on prod and gets worse every scan.

**How to apply:** Any new endpoint reading `serp_rank_snapshots` or `serp_feature_ownership` should filter to the specific dates it needs and let Postgres count. `serp_snapshot_site_date_idx (website_id, snapshot_date)` supports these.

Also: the API server uses `compression()` gzip middleware, with a filter that EXCLUDES `Content-Disposition: attachment`, `text/csv`, and `application/octet-stream` responses — streamed CSV/backup downloads must keep flushing progressively. Keep the middleware after the Clerk proxy mount. Any new streaming/download route must set those headers before writing, or it will be buffered by gzip.
