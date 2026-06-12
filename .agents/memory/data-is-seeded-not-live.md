---
name: Command Center runs on seeded demo data
description: What is real vs. seeded in the integrations/sync layer, so future work doesn't assume live data exists.
---

# Most metrics are seeded; only property *discovery* hits real APIs

Command Center's UI and schema are built out, but the data pipeline is largely demo/seeded:

- **Real live API calls exist only in `discoveryEngine.ts`** — it lists Google Search
  Console *sites* and Cloudflare *zones* to discover properties. That's it.
- **Performance metrics are NOT pulled live.** Clicks/impressions/CTR/position, GA4
  sessions/users/conversions/revenue, Cloudflare analytics, Bing, and Yandex numbers are
  all seeded rows. `POST /api/sync/trigger` is a `setTimeout` simulation, not a real sync.
- **No background OAuth token refresh.** `POST /connections/:id/refresh` just resets the
  status string; it does not call the Google token endpoint.
- **GA4 properties are not auto-discovered** (discovery only does GSC + Cloudflare).
- **Bing / Yandex have no real fetch implementations** anywhere.

**Why this matters:** anything that needs *real* numbers (true sync engine, quota meters,
token refresh, Bing/Yandex/GA4 data, auto-syncing newly discovered properties) is blocked
on live OAuth credentials + connected accounts the user must supply — it cannot be built or
verified from seed data alone. Don't claim these are "done" just because the UI renders.

**How to apply:** when extending integrations, decide explicitly whether you're enriching
the seed/demo layer or wiring a real provider API (which requires credentials in the
in-app Platform Credentials wizard first).
