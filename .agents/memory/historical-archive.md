---
name: Historical Archive & Data Insurance
description: Data Archive page, real pg_dump backups, and YoY chart mode — design constraints and gotchas
---

# Historical Archive & Data Insurance

The "data insurance" surface: a Data Archive page (`/archive`), real DB backups,
and a Year-over-Year chart toggle on Website Detail.

## Backups are REAL, not seeded
- The backup service shells out to real `pg_dump -Fc` (via `execFile`, args as an
  array — no shell interpolation) and verifies the archive with `pg_restore -l`
  before marking a run `verified`. Files go to a gitignored backup dir.
- The restore procedure is documented AND tested in `artifacts/api-server/RESTORE.md`.
  **Why:** the requirement was explicit that the *restore* be verified, not just the
  backup. A verified restore into a scratch DB matched live row counts.
- The seed for this feature inserts backup-history ROWS only (for the admin UI); it
  does NOT create dump files. Backups are not a deterministic metric generator, so —
  unlike most other features here — there is **no service/seed byte-identical mirror**.
- **Consequence for testing per-file admin actions** (download/verify/restore-check):
  most seeded `backup_runs` rows have NO file on disk → `getBackupFile` returns 410.
  Only the newest few rows (created by the real nightly cron / a manual "Run backup")
  have actual `.dump` files. Act on the topmost completed row, or trigger a fresh
  backup first.

## Per-file admin actions: download / verify / restore-check
- Three admin-only endpoints act on a single backup: `GET /backups/:id/download`
  (streams the `.dump`), `POST /backups/:id/verify` (re-runs `pg_restore -l`), and
  `POST /backups/:id/restore-check`.
- **Restore-check is a guarded scratch-DB smoke test, NOT a live restore.** It
  `CREATE DATABASE`s a throwaway, `pg_restore`s into it, compares per-table row counts
  live-vs-restored, then `DROP DATABASE ... WITH (FORCE)` in `finally`. It must NEVER
  throw for environment limits — if `CREATE DATABASE` isn't allowed it returns
  `ok:false` with a reason. There is intentionally NO one-click live restore.
  **Why:** restoring over live data is destructive; the requirement was a *safe*
  verification action, so the smoke test is sandboxed and self-cleaning.
- **Row-count mismatches in restore-check are EXPECTED and not a bug** when live data
  changed since the backup was taken (nightly ingestion/cron crons add rows during the
  day). The result `message` says so; don't "fix" it by forcing equality.

## Scheduled integrity checks (admin-configurable cadence)
- The cron fires **daily 03:00 UTC** but is gated by an admin-configurable cadence
  (`off`/`daily`/`weekly`, default `weekly` to preserve old Sunday-only behavior).
  `shouldRunIntegrityCheckNow(cadence)` decides per-tick: off→never, daily→always,
  weekly→Sundays only. Cadence is stored PLAINTEXT in `app_settings` under key
  `backup_integrity_cadence` (it reuses the `valueEncrypted` column but is NOT
  encrypted — it's not a secret). Set via admin `PATCH /backups/integrity-schedule`.
- Each run (including skipped no-backup runs) appends one row to
  `integrity_check_runs` (separate history table, `backup_id` nullable→set null) via
  best-effort `recordIntegrityHistory`. `getBackupOverview` returns `integrityCadence`
  + recent 20 `integrityHistory` + a dynamic `integrityCheckSchedule` label. The
  `/archive` Backups card has a cadence `Select` + an admin-only history table.
  **Why a new table, not more columns on `backup_runs`:** a run may have no target
  backup (none completed yet), and we want a full chronological audit of every check
  attempt independent of which backup it hit.
- The per-backup verdict is STILL also persisted onto `backup_runs`
  (`integrity_ok` boolean nullable, `integrity_checked_at`, `integrity_message`) via
  `persistIntegrityResult` — the history table is additive, not a replacement.
  Manual trigger: admin `POST /backups/integrity-check` (triggeredBy `manual`).
- **Tri-state verdict, and the alert rule hangs off it.** `integrity_ok = true`
  (restore succeeded — row-count drift is still a pass), `false` (real failure),
  `null` = inconclusive (env limit: `CREATE DATABASE` not permitted →
  `environmentLimited`). An Alert (`backup_integrity` type, severity critical, dedupe
  `backup_integrity:${backupId}`) fires on `false` ONLY. Inconclusive must NEVER alert
  — sandboxed/prod-restricted envs would false-alarm weekly otherwise.
  **Why:** row-count drift is the normal/expected state (see above), so alerting on it
  would make the check pure noise.
- **`false` (alert-worthy) has TWO sources, both must alert:** (1) the restore ran but
  a live-populated table came back empty (data missing from the archive), and (2)
  `restoreBackupCheck` *threw* before it could run — e.g. the chosen newest backup's
  dump file is gone from disk (410). The scheduled wrapper must NOT swallow that throw
  as inconclusive; a missing/unreadable dump is a genuine data-insurance failure. Only
  the in-restore env-limit branch (CREATE DATABASE denied, caught internally) yields
  `null`.
- **Multi-channel (email/Slack) delivery is automatic — do NOT add a separate path.**
  `backup_integrity` alerts go through the standard `createAlert` → `fanoutDelivery`,
  so email/Slack honoring per-user prefs + severity thresholds works for free. The
  only gating that matters is calling `createAlert` solely on `integrityOk === false`
  (never on `null`/pass). Regression test: `backupService.integrity-notify.test.ts`
  exercises the REAL createAlert/fanout (alertService unmocked).

## Provisioning model blocks fresh-admin e2e tests
- This app has **no client-side `/me/provision` call** — the frontend only does
  `GET /me`, which `requireAuth`-403s for any Clerk user without a matching DB row.
  A fresh `testClerkAuth` user is never provisioned, so a `[DB] UPDATE users SET
  role='admin' WHERE email=...` matches zero rows and the admin UI never renders.
  **How to apply:** to exercise admin-gated UI, validate the risky server logic
  directly (e.g. replicate the exact shell sequence against a real dump) rather than
  fighting the Clerk provisioning model in a UI e2e run.

## YoY unlocks at 13+ months — flagship site is now backfilled
- The flagship site `tigongolfcarts.com` (website id 1) now has ~14 months of
  continuous daily GSC history via `scripts/src/seedYoyHistory.ts`
  (`pnpm --filter @workspace/scripts run seed:yoy-history`), so its Website Detail
  YoY toggle is live. Other sites still have only the short recent window, so YoY
  stays hidden for them by design.
- The backfill PREPENDS rows strictly before the existing earliest row and never
  touches the real recent window; re-running clears+reinserts only that prepended
  range (idempotent). GSC-only (source "gsc", sessions null) to match existing rows.
- **Why YoY was hidden originally:** real seeded source history was short (well under
  a year), so no source met the 13-month threshold. Backfilling was out of scope for
  Phase 8.9; this seed is the deliberate, later opt-in.
- **How to apply:** the metrics endpoint returns a `yoyAvailable` flag plus a nullable
  prior-year series computed parallel to the current daily window; the frontend aligns
  them by index after slicing both to the selected period. The metrics window must be
  the **most recent** N days (order desc + limit, then reverse) — anchoring to the
  oldest rows misaligns YoY once history grows.

## Orval naming-collision gotcha (important, reusable)
- **Do NOT add a query param to an endpoint that already has a path param if you rely
  on orval codegen.** orval-zod names path-param schemas `XxxParams` and the react
  side names query-param types `XxxParams` too → duplicate `export *` member →
  `TS2308` at `typecheck:libs`, which fails the whole `codegen` run.
- **How to apply:** prefer returning the optional data unconditionally (gated by a
  server-side availability check) over introducing a query-param toggle, OR give the
  query-param schema a distinct name. Here the toggle was dropped and the series is
  always included when available.

## YoY availability needs coverage, not just span
`yoyAvailabilityForWebsite` must require BOTH a >=13-month earliest→latest span AND dense daily coverage (count(distinct date) >= requiredDays * ~0.9). Span alone is a false-positive trap: sparse/gapped rows spanning 13+ months would wrongly enable YoY and produce misleading comparisons. The comment says "continuous daily history" — enforce it, don't just check endpoints.
