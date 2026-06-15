# TIGON Nexus

A unified AI marketing intelligence and publishing platform for Tigon Golf Carts' internal team. Manage and monitor performance across 400+ websites from a single mission-control interface.

> The product is branded **TIGON Nexus** in all user-facing surfaces. The artifact/package directory remains `command-center` for stability.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/command-center run dev` — run the frontend (port auto-assigned)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Auth: Clerk (Google-only, restricted to @tigongolfcarts.com)
- Frontend: React + Vite, Tailwind v4, shadcn/ui, Recharts
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — Source of truth for all API endpoints
- `lib/db/src/schema/` — Database schema (users, connections, websites, metrics, sync jobs)
- `artifacts/api-server/src/routes/` — All API route handlers
- `artifacts/command-center/src/pages/` — All frontend pages
- `artifacts/command-center/src/components/` — Shared UI components

## Architecture decisions

- Clerk auth with Google-only sign-in; domain restricted to @tigongolfcarts.com server-side via `/me/provision` endpoint
- First user to provision becomes Admin; subsequent users default to Viewer role
- Platform credentials (OAuth client ID/secret) are AES-256-CBC encrypted at rest using SESSION_SECRET
- API routes require Clerk JWT via cookie (no Bearer token in browser calls — cookie-based per Clerk docs)
- Portfolio data is computed on-the-fly from website aggregates (no separate portfolio table)
- AI Insights use a **Replit-managed Anthropic integration** (no bring-your-own key; billed to Replit credits). The Setup Wizard shows Anthropic as a managed, pre-configured card — its credentials cannot be edited via PUT.
- AI cost control: 6h cache per scope, in-flight locks (HTTP 409 on concurrent duplicate), and admin-only gating on forced/uncached generation + digest generation. See `.agents/memory/ai-cost-control.md`.

## Product

- **Dashboard** — Portfolio overview: KPI tiles, website fleet table (sortable/filterable/star-able), movers panel
- **Website Detail** — Per-site metrics chart, top search queries, opportunity flags (striking distance, low CTR, traffic drop)
- **Connections Hub** — OAuth connection cards per platform, status badges, reconnect flow
- **Platform Credentials** — Admin wizard to store/test OAuth client credentials for 5+ platforms
- **User Management** — Admin interface to manage team roles
- **Sync Status** — View sync job history and trigger manual syncs
- **AI Insights** — Anthropic Claude-powered insights panel on Dashboard (portfolio) and Website Detail (site): categorized insights (working/declining/gap/quick_win/trend), action plans, interactive status (Done/Snoozed/Dismissed)
- **Weekly Digest** (`/digest`) — AI-curated top-10 actions, auto-generated every Monday 08:00 UTC via cron
- **AI Results** (`/results`) — tracks metric improvement after insights are marked Done (baseline snapshot vs. current)
- **AI Usage** (`/settings/ai-usage`, admin) — token/cost accounting per Claude run
- **Publisher** (`/publisher`) — Social publishing: composer (write once, customize per platform: Meta/X/LinkedIn/YouTube), Queue/Calendar/Media Library tabs, AI-assist copy variations, approval workflow (draft → approved → scheduled → published). Publishing is simulated; per-target analytics are seeded. Post/media mutations are publisher/admin-only. See `.agents/memory/social-publisher.md`.
- **UTM Attribution** (`/attribution`, settings `/settings/utm`) — Seeded/deterministic attribution loop for the Publisher. Posts carry `utmEnabled`/`utmCampaign`/`landingUrl`; on schedule/publish each target gets a UTM-tagged URL honoring per-post campaign + global naming convention (stored in `app_settings`, admin-editable on `/settings/utm`). `postAttributionTable` holds seeded GA4-style sessions/conversions/revenue per post-target per day (LinkedIn high / X low conv multipliers → "LinkedIn 3x X" insight). Attribution rows exist ONLY for published posts with UTM enabled. `/attribution` page: period/platform filters, KPI tiles, Platform ROI, Top Performing Posts, By Campaign, CSV export, admin-only Regenerate. Feeds AI portfolio insights; read-only MCP tool `get_post_attribution`. Daily regen cron 07:00 UTC. Service (`attributionService.ts`) and seed (`scripts/src/seedPhase85.ts`) generators must stay byte-identical. See `.agents/memory/utm-attribution.md`.
- **Audit Log** (`/settings/audit`, admin) — Chronological record of connections (connect/disconnect/reconnect), syncs, post status/publish changes, role changes, and data-source edits. Filterable by entity type + free-text; CSV export. Events written best-effort via `writeAuditLog` with an actor email snapshot; system events show "system".
- **Claude MCP Connector** (`/mcp`) — Remote MCP server (StreamableHTTP, stateless) exposing 24 read-only tools + 3 prompts over the portfolio/website/insights/connections/sync/merchant/competitor data (incl. compare_websites, list_opportunities, get_merchant_status, get_share_of_voice, get_competitor_movements, get_ai_visibility, get_paid_performance, get_call_conversions). Domain restriction (@tigongolfcarts.com) is re-enforced on every MCP request, not only at authorize time. Secured by an in-house **OAuth 2.1 + Dynamic Client Registration** authorization server bridged to the Clerk session (consent page `/oauth/authorize` is Clerk-gated, re-enforces @tigongolfcarts.com). Opaque SHA-256-hashed, DB-backed, revocable access+refresh tokens; per-user rate limit (60/min); every tool call audit-logged. **Connect to Claude** settings page (`/settings/connect-claude`) shows the MCP URL + setup steps and a Connected Apps list with Revoke. See `.agents/memory/mcp-oauth-connector.md`.
- **Share of Voice** (`/websites/:id/competitors`) — Per-site competitor & SERP intelligence: priority keyword sets (manual + promoted from top queries) and named competitor domains, configurable seeded SERP tracking (daily/weekly + enable toggle) with monthly cost estimate, Share-of-Voice leaderboard + trend chart (us vs each competitor, % top-10), position-change attribution (keywords competitors overtook us on, week/month), and SERP-feature ownership. Mutations are admin/analyst-gated (`requireAnalyst`) server- and client-side. SERP data is deterministic/seeded — no live APIs. Competitor movements feed AI site-scope insights; 2 read-only MCP tools (get_share_of_voice, get_competitor_movements). See `.agents/memory/serp-share-of-voice.md`.
- **Alerting & Anomaly Detection** (`/alerts`, prefs `/settings/alerts`) — DOW-aware rolling-baseline anomaly detection, critical checks (broken connections, failed posts, merchant disapproval, traffic drops), and **simulated** uptime/SSL monitoring (no live ping of 400+ domains). Multi-channel delivery (in-app/email/Slack — all simulated/recorded; Slack webhook encrypted in `appSettingsTable` via admin card on Platform Credentials). Per-user notification preferences (channels, min severity, muted types, starred-only). Acknowledge/resolve workflow with a strict dedupe invariant (alerts never leave `resolved` — see `.agents/memory/alerting-anomaly.md`). Notification bell + unread badge in the header; uptime % column on the Dashboard fleet table. Recent critical/high alerts feed AI portfolio + site insights. Detection cron daily 06:30 UTC; uptime cron every 5 min (pruned). acknowledge/resolve = any user; test-alert/run-detection/slack-webhook = admin-only.
- **Technical SEO Health** (`/technical` + per-site panel on Website Detail) — Seeded/deterministic technical layer: Core Web Vitals (per key page, mobile trend), a depth/rate-configurable **simulated** crawler (broken links, redirect chains, missing/duplicate titles & meta, missing H1, noindex-with-traffic, orphan pages, oversized images), structured-data validation (Product/LocalBusiness/FAQ/Review/Breadcrumb/Organization), and a per-site **Technical Health Score** folded into `websites.healthScore` (50% technical + 50% perf via `healthService`). Per-site panel shows CWV trend + latest-by-page + findings-by-severity + structured-data status; portfolio `/technical` page has severity/search filters, sortable table, CSV export, and an admin-only Run Crawl. Crawl cron every 6h (due sites only); manual run-crawl forces all enabled sites (admin). Feeds AI site-scope insights; read-only MCP tool `get_technical_issues`. Service and seed (`scripts/src/seedPhase83.ts`) generators must stay byte-identical. See `.agents/memory/technical-seo-health.md`.
- **AI Search Visibility** (`/ai-search`) — Seeded/deterministic layer measuring how visible sites are to AI assistants: per-bot AI crawler activity over time (GPTBot, ClaudeBot, Google-Extended, PerplexityBot, Bingbot/Copilot, Amazonbot, Bytespider, other), a robots.txt/llms.txt audit (blocked AI bots, missing llms.txt), AI Overview citation presence (REUSES `serpFeatureOwnershipTable` feature `ai_overview` — no new citation table), and a per-site **AI Visibility Score** stored on `websites.aiVisibilityScore` (0.45 crawler-coverage + 0.35 citation-rate + 0.20 robots-readiness). Portfolio page has KPI tiles (avg score, invisible count, AI requests 7d), a by-bot bar chart, and a sortable sites table with CSV export + admin-only Run Checks. "Invisible to AI" = zero AI crawler requests in 7d. Feeds AI site-scope insights; read-only MCP tool `get_ai_visibility`. Service (`aiVisibilityService.ts`) and seed (`scripts/src/seedPhase84.ts`) generators must stay byte-identical. See `.agents/memory/ai-search-visibility.md`.
- **Paid Channels & Call Tracking** (`/paid` + per-site panels on Website Detail) — Seeded/deterministic paid-advertising layer: Google Ads & Microsoft Advertising campaign performance (spend/clicks/conversions/ROAS/CPA) plus CallRail phone-call conversions (by source, qualified, value, masked caller). Portfolio `/paid` page has KPI tiles (spend/conversions/ROAS/calls), spend trend, accounts + top-campaigns tables, CSV export, and admin-only Run Ingestion. Website Detail gains a `PaidPerformancePanel` (campaigns + a blended paid+organic keyword footprint that flags **wasted spend** — paid terms where organic position ≤ 1.5 & paid cost > 0) and a `CallConversionsCard`. Connectors (`google_ads`/`microsoft_ads`/`callrail`) are token-based (`oauthSupported:false`) and route through the Platform Credentials wizard. `ad_keywords` are seed-only (built from organic top queries to force overlap). Service (`paidChannelsService.ts`) and seed (`scripts/src/seedPhase86.ts`) generators must stay byte-identical. Daily ingestion cron 07:15 UTC. 2 read-only MCP tools (`get_paid_performance`, `get_call_conversions`). See `.agents/memory/paid-channels.md`.
- **Reviews & Local Reputation** (`/reviews`) — Seeded/deterministic Google Business Profile layer: per-location rating trends, review velocity & response rate, local-search performance (search/map views, direction requests, calls), a filterable review feed, and ≤3★ negative-review alerts (reuses the Alerting system; `negative_review` alert type, dedupe `negative_review:${reviewId}`, severity high if stars ≤1 else medium). AI-drafted brand-voice responses (Anthropic, templated fallback) **require explicit human approval before a simulated GBP post — responses are NEVER auto-posted**: `approveAndPostResponse` hard-gates on an existing draft (`ResponseGateError`). Connector `google_business` is token-based (`oauthSupported:false`) via the Platform Credentials wizard. Portfolio page has KPI tiles, rating trend chart, per-location cards, reviews feed with Draft/Approve actions, CSV export, and admin-only Run Ingestion. Service (`reviewsService.ts`) and seed (`scripts/src/seedPhase88.ts`) generators must stay byte-identical. Daily ingestion cron 07:30 UTC. See `.agents/memory/reviews-local-reputation.md`.
- **Change Log & Annotations** (`/changelog` + per-site timeline on Website Detail) — Unified timeline of events correlated with traffic shifts. Two tables back it: `annotationsTable` (manual CRUD events + auto-logged discoveries/connection changes; `source` manual|auto) and `algorithmUpdatesTable` (seeded/updatable Google update reference). `getAnnotations()` merges both into one list with a `kind` discriminator (`annotation` editable | `algorithm` read-only). Manual annotations support full CRUD; auto-generated rows (`source='auto'`) and algorithm items are immutable (403 on edit/delete). Edit/delete gated to creator-or-admin server- and client-side. Recharts `ReferenceLine` markers (`annotationMarkers` helper) appear on trend charts — markers require an exact date match against rendered data points. Auto-hooks fire on new-site discovery and connection disconnect/reconnect (best-effort, never break the primary flow). Feeds AI portfolio + site insights (`changeLog` context); read-only MCP tool `get_annotations`. NO service/seed byte-identical mirror (curated static list + real rows, not generated metrics). See `.agents/memory/change-log-annotations.md`.
- **Historical Archive & Data Insurance** (`/archive` + YoY toggle on Website Detail) — "Data insurance" surface. Data Archive page shows, per data source, how much history we hold (computed honestly from min/max date of each seeded series table) vs each platform's own retention limit (GSC 16mo, GA4 14mo, GBP 6mo, Paid 36mo, CWV 6mo, SERP first-party), with coverage status (system-of-record / beyond-platform / building-history). **Real** nightly DB backups (`backupService.ts`: `pg_dump -Fc` → verified via `pg_restore -l` → pruned to 14) recorded in `backup_runs` (schema `lib/db/src/schema/backups.ts`), surfaced in an admin-only Backups section (status, Run Backup, history). Each completed backup row has admin-only per-file actions: **Download** the `.dump` (`GET /backups/:id/download`, octet-stream), **Re-verify** (`POST /backups/:id/verify` re-runs `pg_restore -l` + refreshes tableCount/verified), and a guarded **Restore check** (`POST /backups/:id/restore-check` restores into a throwaway scratch DB, compares per-table row counts live vs restored, drops the scratch DB; never touches live data, returns `ok:false` if `CREATE DATABASE` is not permitted). Mismatches are expected when live data changed since the backup. There is intentionally no one-click LIVE restore. Restore is documented AND tested (`artifacts/api-server/RESTORE.md`). Year-over-Year chart mode on Website Detail Performance Trends unlocks only at 13+ months of continuous history — currently always hidden by design since seeded history is short (no backfill). `getWebsiteMetrics` returns `yoyAvailable` + `yoy` (nullable, parallel to `daily`; always included when available — NO query param, to avoid an orval `XxxParams` name clash). Backups are seeded ROWS only (no service/seed byte-identical mirror). Nightly backup cron 02:00 UTC. See `.agents/memory/historical-archive.md`.
- **Sync Status enhancements** (`/settings/sync`) — Per-data-source API quota meters and admin-editable sync frequency (manual/hourly/every_6h/every_12h/daily) + enable toggle; CSV export of sync job history.
- **CSV export** — Client-side only (`src/lib/exportCsv.ts`); buttons on Audit Log, Sync Status, Dashboard fleet, and AI Usage. Central formula-injection guard in `escapeCell`. See `.agents/memory/audit-and-exports.md`.
- **Theme** — Real light/dark themes (`:root` light, `.dark` dark) persisted in localStorage (`src/lib/theme.ts`), initialized in `main.tsx` before render.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- The API server uses cookie-based Clerk auth. Do NOT add Authorization headers or Bearer tokens for browser API calls.
- `pnpm --filter @workspace/db run push` must be run after schema changes before the API server picks them up
- The Clerk proxy middleware must be mounted BEFORE body parsers in app.ts
- Credentials are encrypted with `SESSION_SECRET` — changing this env var will invalidate all stored platform credentials

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See the `clerk-auth` skill for auth setup and customization details
