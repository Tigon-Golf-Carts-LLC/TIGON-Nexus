---
name: Real-data migration (demo → real Cloudflare/Google)
description: Plan + constraints for replacing simulated metrics with real ingestion and removing seed/demo data.
---

# Demo/seed data
- The 12 demo golf-cart domains were created by `scripts/src/seedPhase*.ts`, run **manually one time**. Seeds are NOT invoked on deploy/publish/startup (post-merge.sh only does `pnpm install` + `db push-force`). So demo data does NOT regenerate — removal = just delete rows.
- All website dependents are FK `onDelete: cascade | set null`, so `DELETE FROM websites` cleans every per-site series table automatically.
- **Prod DB is read-only to the agent** (executeSql rejects writes against `environment:"production"`). Prod data cleanup therefore must go through the running app. Solution shipped: admin-only `POST /api/admin/reset-sample-data` (maintenanceService.resetSampleData) + a "Remove sample data" card on the Connections page (admin-gated). Deletes websites (cascade) + sync_jobs + discoveries; keeps connections/credentials/users/app_settings.

# Why metrics look fake
- **Every** metric is simulated by deterministic generators (`mulberry32(hashString(domain))`) in `lib/*Service.ts` (paidChannels, serp, reviews, aiVisibility, technical, alerts) + seeded fleet aggregates on the `websites` table. Connecting real accounts alone does NOT make numbers real — the generators must be replaced.

# Real-data plan
- **GSC Search Analytics is the core** real source: maps directly to dashboard clicks/impressions/CTR/position. `POST webmasters/v3/sites/{siteUrl}/searchAnalytics/query` (dims date / query / page) → `website_daily_metrics` (source 'gsc') + `website_top_queries` + `website_breakdowns`.
- **No Google token-refresh helper exists.** `exchangeGoogle` stores access+refresh tokens (encrypted via `lib/crypto.ts` encrypt/decrypt) on the connection row with `token_expires_at`. Ingestion needs a helper: if expired, POST `oauth2.googleapis.com/token` with refresh_token + client_id/secret (decrypted from platform_credentials) → update row.
- Discovery (`discoveryEngine.ts`) already real: `fetchCloudflareZones` (paginated) + `fetchGoogleSearchConsoleSites` insert domains with `dataStatus:'new'`. Multi-Google supported (upsert by platform+externalAccountId).
- GA4 Data API (`analyticsdata.googleapis.com/v1beta/properties/{id}:runReport`) and Cloudflare GraphQL analytics are secondary.

# Real ingestion shipped (replaces simulated for real domains)
- All simulated crons + their manual "Run" endpoints are gated by `simulatedDataEnabled()` (featureFlags.ts) — they no-op / return 400 with `SIMULATED_DISABLED_MESSAGE` so the app never invents numbers for real domains. **Why:** the whole product promise is "real data or honest empty state, never fabricated".
- Real ingesters (GSC Search Analytics, GA4 sessions, Cloudflare GraphQL) live in `ingestionService.ts`, dispatched from sync + their own crons. `website_daily_metrics` carries a `source` column and has NO unique constraint, so ingesters must **delete-by-(website,source) then insert** (never upsert). Numeric cols are STRINGS — format with `.toFixed`. Cloudflare bot-% is left null (not derivable honestly from the API).
- Real ingestion is NOT E2E-verifiable until the user connects real GSC/GA4/Cloudflare accounts.

# Digital Assets collective view
- `/assets` aggregates the fleet entirely client-side from the websites list endpoint — no new backend. **Why:** portfolio data is computed on-the-fly from per-site aggregates; a separate group/portfolio table is intentionally avoided.
- Grouping model: explicit per-row selection wins; if nothing is selected the current filtered set IS the collective scope. **Selection must be derived from the full loaded list, NOT the filtered list** — otherwise manual selections silently vanish when filters change. Tag/status are pure filters (no auto-selection) to avoid contradictory behavior under an active search.
- Aggregate honesty: avg position is impressions-weighted; every tile shows "—" when the scope is empty or the underlying source (GA4 sessions / Cloudflare) isn't connected — never 0-as-measured.

# Asset management on /assets (delete, discover, underperformers)
- Individual asset delete = admin-only `DELETE /api/websites/{id}` (gated by `req.userRole !== "admin"` inline; no `requireAdmin` middleware exists — copy the inline pattern). Handler also deletes `discoveriesTable` rows by websiteId first, else the domain re-surfaces as a "new" discovery (FK is `set null`, not cascade, so the discovery row survives).
- "Discover from accounts" reuses the existing `POST /api/discoveries/run` (not admin-gated server-side, but UI button shown to admins only) — it scans ALL connected accounts and auto-creates websites. No new endpoint needed.
- Underperformer flags are computed CLIENT-SIDE from the websites list (same thresholds as per-site opportunity flags in `GET /websites/:id`): clicks down ≥20%, CTR<2% on >100 impressions, avg position >15, health<50, synced-but-zero-traffic, error status. Each flag carries a human reason string. **Why client-side:** keeps it consistent with the on-the-fly portfolio model; no aggregated underperformer endpoint.

# User prerequisites (agent cannot do these)
- Cloudflare: create read API token, paste in Connections.
- Google: set OAuth consent screen to **Internal** (tigongolfcarts.com Workspace) to avoid Google verification for sensitive analytics.readonly/webmasters.readonly scopes; add prod redirect URI; enable Analytics + Search Console APIs; then connect each Google account.
- Republish so the configured admin email becomes admin (server-side ADMIN_EMAILS allowlist) and can configure credentials + use the purge control.
