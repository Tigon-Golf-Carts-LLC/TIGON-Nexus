---
name: Sync job failure surfacing
description: How GSC/GA4/Cloudflare ingestion surfaces failures on sync jobs and connections, and the shared-job pitfall.
---

# Sync job failure surfacing

Ingestion (`ingestionService.ts`) writes failure state to two surfaces the UI already renders: `sync_jobs.errorMessage` (+ status `failed`) and `connections.errorMessage` (+ status `error`). The `sync_status` enum is only `pending/running/completed/failed` (no "partial"), so any per-item/zone failure marks the whole job `failed` with a summary message that still reports how many succeeded.

**Shared-job pitfall (the important one):** the manual "all" sync trigger runs GSC → GA4 → Cloudflare sequentially on ONE jobId. Each stage's start-of-run update flips status back to `running` but does NOT clear `errorMessage`. So finalize must detect a prior failure via `status === "failed" || errorMessage != null` (status alone is unreliable — a later stage resets it). `finalizeSyncJob` does this, and also accumulates `propertiesSynced` and joins error messages across stages, so a later successful stage can never erase an earlier stage's failure.

**Why:** failures used to be caught-and-logged silently; jobs always showed `completed` and connections stayed `connected`, so a broken platform (0 data landing) was invisible to the user.

**How to apply:** when adding a new ingestion stage or a new metered source, route its final job write through `finalizeSyncJob` (never a raw `status: "completed"` update), and surface platform-level breakage on the connection too. Keep the job-level error message as actionable as the connection-level one (pass the raw error through, don't drop it).

## Cloudflare zone analytics permission
Cloudflare zone analytics GraphQL needs the token permission `com.cloudflare.api.account.zone.analytics.read` ("Zone Analytics → Read"). A token can list zones fine but still fail every per-zone analytics query without it — that's the classic "0 Cloudflare data on all sites" cause. `describeCloudflareZoneFailure` converts that raw permission error into an actionable "update the token and reconnect" message; reuse it rather than surfacing the raw GraphQL error.
