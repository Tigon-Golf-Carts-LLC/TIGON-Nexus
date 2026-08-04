---
name: Durable database backups
description: How real backups work (object storage + autoscale catch-up) and the gotchas found while building them
---

- Local `.backups/` is ephemeral in production (autoscale); every verified `pg_dump` is uploaded to the private App Storage bucket (`PRIVATE_OBJECT_DIR/backups/`), recorded in `backup_runs.storagePath`. Download/verify/restore-check re-fetch from the bucket when the local file is gone.
- **Why:** the Aug 2026 data loss found the newest backup was months old and only on workspace disk.
- Autoscale sleeps through fixed cron slots. `ensureFreshBackup()` (startup + hourly) runs a backup whenever the newest completed one is >24h old — any traffic that wakes the app guarantees a daily backup. Don't rely on the 02:00 cron alone in prod.
- Upload failure does NOT discard the local dump; it raises a critical `backup_integrity` alert ("Backup not stored durably"). Tests disable uploads via `BACKUP_OBJECT_STORAGE=off`.
- Schema activation: the four new backup_runs columns (`storage_path`, `integrity_checked_at`, `integrity_ok`, `integrity_message`) and `integrity_check_runs` table live in the Drizzle source (`lib/db/src/schema/backups.ts`). Post-merge `pnpm --filter db push-force` applies them to dev; Replit publish-time diff applies them to prod before new instances start.
- **@workspace/db dist must be rebuilt** (`cd lib/db && npx tsc -p tsconfig.json`) whenever the schema source changes — the api-server uses TypeScript project references and reads compiled declarations from `lib/db/dist/`, not source. Missing this step causes typecheck failures on enum types.
- **Pre-publish safety:** Replit network isolation prevents direct `pg_dump` from dev → prod. Pre-publish procedure: (1) run `bash scripts/pre-publish-check.sh` (reads committed baseline JSON, requires operator PITR confirmation before exiting 0), (2) verify PITR window in Database pane, (3) publish. After publish, `ensureFreshBackup` runs immediately on startup (confirmed in dev logs).

**How to apply:** any change touching backup_runs, the backup service, cron scheduling in prod, drizzle push failures, or the @workspace/db dist.

## Schema drift check
Startup drift check (api-server schemaDriftCheck) diffs all Drizzle pgTables vs information_schema and logs ERROR on missing tables/columns (additive-only; DB extras ignored).
**Why:** backup_runs was missing 4 columns and integrity_check_runs didn't exist — writes silently dropped data.
**Gotcha:** `pnpm run push` in lib/db can prompt interactively (e.g. unique constraint on populated serp_rank_snapshots offering TRUNCATE) — for additive-only fixes, apply plain `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` SQL via psql instead.
