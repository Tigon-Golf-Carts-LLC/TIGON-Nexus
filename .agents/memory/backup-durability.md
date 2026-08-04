---
name: Durable database backups
description: How real backups work (object storage + autoscale catch-up) and the gotchas found while building them
---

- Local `.backups/` is ephemeral in production (autoscale); every verified `pg_dump` is uploaded to the private App Storage bucket (`PRIVATE_OBJECT_DIR/backups/`), recorded in `backup_runs.storagePath`. Download/verify/restore-check re-fetch from the bucket when the local file is gone.
- **Why:** the Aug 2026 data loss found the newest backup was months old and only on workspace disk.
- Autoscale sleeps through fixed cron slots. `ensureFreshBackup()` (startup + hourly) runs a backup whenever the newest completed one is >24h old — any traffic that wakes the app guarantees a daily backup. Don't rely on the 02:00 cron alone in prod.
- Upload failure does NOT discard the local dump; it raises a critical `backup_integrity` alert ("Backup not stored durably"). Tests disable uploads via `BACKUP_OBJECT_STORAGE=off`.
- Schema drift gotcha: dev DB was missing `integrity_*` columns that existed in the Drizzle schema (drizzle push blocked by an unrelated interactive prompt on serp_rank_snapshots unique constraint); additive columns were applied with plain `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` via psql. Prod gets schema on republish.
- Production activation requires a republish — which itself is the risky operation (see prod-data-loss memory); always confirm a fresh durable backup before republishing.

**How to apply:** any change touching backup_runs, the backup service, cron scheduling in prod, or drizzle push failures.
