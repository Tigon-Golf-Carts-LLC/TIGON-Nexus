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
