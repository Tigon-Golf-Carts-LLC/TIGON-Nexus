---
name: Alerting & Anomaly Detection
description: How the alerts/notifications/uptime subsystem works and the invariants that keep dedupe correct.
---

# Alerting & Anomaly Detection

Seeded/deterministic, matching the app's no-live-API philosophy.

- **Uptime/SSL is simulated**, not a live HTTP ping of the 400+ domains. `runUptimeChecks` writes rows deterministically, chunked + self-pruning. Daily/per-5-min crons live in `artifacts/api-server/src/index.ts`.
- **Email/Slack delivery is recorded, not sent.** Slack webhook URL is encrypted in `appSettingsTable` (same AES-256-CBC + SESSION_SECRET scheme as platform credentials).
- **Critical checks read real fields where they exist** (connections.status='error', social post targets failed, merchant disapproval, traffic drop from clicks, `index_drop` from `websites.impressionsChange`). `manual_action` and `security_issue` have **no live data source**, so they flag a small, bounded, deterministic per-domain subset (stable hash rank, capped) — demo-safe and stable across runs. Both are severity `critical`.
- **Every detection run records a sync_jobs row + audit entry**, including zero-alert runs, so executions are traceable. Sources: `anomaly_detection`, `critical_checks`, `uptime_monitor`. `runCriticalChecks` runs on every sync completion and on the daily cron.

## Dedupe invariant (don't break this)

`createAlert` dedupes on a per-(type, websiteId) key and **blocks a new alert unless the prior one is `resolved`**. Therefore alert status transitions must be one-directional:

- acknowledge: only `open → acknowledged`; reject (409) if already `resolved`; no-op if already acknowledged.
- resolve: `open|acknowledged → resolved`; no-op if already resolved.

**Why:** if an already-resolved alert could be flipped back to `acknowledged`, its dedupe key would be "poisoned" — `createAlert` would silently suppress every future legitimate alert of that type/site. A code review caught exactly this bug (acknowledge originally set status unconditionally).

**How to apply:** any new state-transition route or bulk operation on `alertsTable.status` must never move an alert out of `resolved`. If a genuine reopen is ever needed, clear `resolvedAt`/`resolvedByUserId` AND reconcile the dedupe semantics first.

## AI feed

`recentAlertsForContext(websiteId?)` returns unresolved critical/high alerts from the last 14 days; injected into both `buildPortfolioContext` and `buildSiteContext` in `aiService.ts` as `recentAlerts`, and the prompt instructs Claude to treat them as "declining" insights.

## Channel escalation for critical backup-integrity failures

`fanoutDelivery` delegates the per-user channel choice to the pure, exported
`resolveUserDeliveryChannels(...)` (testable without DB mocks). Email/Slack are
opt-in (default off), so by default a critical event only reaches users in-app.

**Escalation rule:** an admin with NO `notification_preferences` row is opted
into email + Slack for `backup_integrity` alerts only (so a broken backup
pipeline always reaches an admin who can act). An admin who HAS a prefs row
keeps full control — explicit channel-off is respected. Non-admins and other
alert types are unchanged.

**Why:** the escalation hangs off `pref == null` (never-configured), not a
forced override, precisely so explicit user preferences still win. Min-severity,
muted-types, and starred-only filters apply before the channel decision. Because
the `backup_integrity` alert is only ever created on `integrityOk === false`,
passes/inconclusive runs never notify — no extra guard needed in delivery.

## Auth gating

acknowledge/resolve = any authenticated user. test-alert, run-detection, and slack-webhook routes = admin-only.
