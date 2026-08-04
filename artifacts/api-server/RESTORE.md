# Database Backup & Restore Runbook

TIGON Nexus runs **real** PostgreSQL backups (custom-format `pg_dump`), not simulated
ones. This document describes how backups are produced and the **tested** procedure
for restoring one.

## Backups

- **Schedule:** nightly at 02:00 UTC (cron in `artifacts/api-server/src/index.ts`).
- **On demand:** admins can trigger a run from **Historical Archive** (`/archive`)
  → "Run backup", or `POST /api/backups/run` (admin only).
- **Catch-up (production):** the deployed app runs on autoscale, so the process may
  be asleep at 02:00 UTC. On server startup and every hour (`:10`), a freshness
  check (`ensureFreshBackup`) runs a backup whenever the newest completed one is
  older than 24 hours — so any traffic that wakes the app guarantees a daily backup.
- **Format:** PostgreSQL custom format (`pg_dump -Fc`), written to `BACKUP_DIR`
  (defaults to `<repo>/.backups`, gitignored). Override with the `BACKUP_DIR` env var.
- **Durable storage:** every verified dump is also uploaded to the private App
  Storage (object storage) bucket under `<PRIVATE_OBJECT_DIR>/backups/`, and the
  object path is recorded in `backup_runs.storagePath`. The local `.backups`
  directory is **ephemeral** in production (wiped on every new autoscale instance);
  the object-storage copy is the real backup. If the upload fails, the run still
  completes but raises a **critical** `backup_integrity` alert ("Backup not stored
  durably") so it never fails silently. Download/verify/restore-check actions
  transparently re-download the dump from object storage when it is missing from
  local disk.
- **Verification:** every backup is validated immediately after creation by running
  `pg_restore -l <file>` (lists the archive table of contents). A run is only marked
  `completed` + `verified` if the listing succeeds. The number of `TABLE DATA`
  entries is recorded as `tableCount`.
- **Retention:** the 14 most recent successful backups are kept; older files are pruned.
- Every backup run is recorded in the `backup_runs` table and audit-logged.

## In-app admin actions (no shell required)

Admins can manage individual backups from **Historical Archive** (`/archive`) → the
"Database backups" table. Each completed row has three actions (all admin-only):

- **Download** (`GET /api/backups/:id/download`) — streams the `.dump` file to the
  browser as `application/octet-stream`.
- **Re-verify** (`POST /api/backups/:id/verify`) — re-runs `pg_restore -l` against the
  file, recounts `TABLE DATA` entries, and refreshes `verified` / `verifiedAt`.
- **Restore check** (`POST /api/backups/:id/restore-check`) — a **guarded smoke test**:
  it restores the dump into a throwaway scratch database, compares row counts of every
  public table against the live DB, then drops the scratch DB. It never touches live
  data. Row-count mismatches are normal when live data has changed since the backup was
  taken (e.g. nightly cron jobs added rows); the result message says so. If the
  environment doesn't permit `CREATE DATABASE`, the action returns `ok:false` with the
  reason instead of failing.

These are convenience/verification actions. **Restoring into the live database is still a
deliberate shell operation** (below) — there is intentionally no one-click live restore.

## Restore procedure (tested)

> Verified end-to-end: a custom-format dump restored into a scratch database produced
> identical row counts to the live database (e.g. `websites=12`, `users=1`). The
> in-app "Restore check" action automates exactly this scratch-DB comparison.

Restore into a **scratch database first** to verify before touching anything live.

```bash
# 1. Pick the backup file to restore
FILE=$(ls -t .backups/*.dump | head -1)   # or choose a specific dated file

# 2. (Optional) confirm the archive is readable and see what it contains
pg_restore -l "$FILE" | grep -c "TABLE DATA"

# 3. Create a scratch database
createdb tigon_restore_check

# 4. Restore the dump into the scratch database
pg_restore --no-owner --no-privileges -d tigon_restore_check "$FILE"

# 5. Spot-check row counts against the live DB
psql tigon_restore_check -tA -c "SELECT count(*) FROM websites;"
psql "$DATABASE_URL"      -tA -c "SELECT count(*) FROM websites;"

# 6. Clean up the scratch database
dropdb tigon_restore_check
```

### Restoring into the live database (destructive)

Only after verifying in a scratch DB. This **overwrites** current data.

```bash
# Restore into the existing database, replacing matching objects
pg_restore --no-owner --no-privileges --clean --if-exists -d "$DATABASE_URL" "$FILE"
```

`--clean --if-exists` drops existing objects before recreating them. Take a fresh
backup first (`POST /api/backups/run`) so you can roll forward again if needed.

## Production restore procedure

Production dumps live in the App Storage bucket (`backup_runs.storagePath`), so they
survive redeploys and instance churn. To restore production data:

1. **Get the dump.** Easiest: log into the production app as an admin →
   **Historical Archive** (`/archive`) → Database backups → **Download** on the run
   you want (this re-fetches the file from object storage automatically). Alternatively,
   download the object directly from the Object Storage pane in the workspace
   (`.private/backups/tigon-nexus-<timestamp>.dump`).
2. **Verify it in a scratch DB first** (same steps as the scratch-database procedure
   above, run from the workspace shell against the downloaded file).
3. **Restore into production.** From the workspace shell, using the **production**
   database URL (get it from the production database pane — never assume it equals
   the dev `DATABASE_URL`):

   ```bash
   pg_restore --no-owner --no-privileges --clean --if-exists \
     -d "$PROD_DATABASE_URL" tigon-nexus-<timestamp>.dump
   ```

4. Take a fresh backup afterwards (admin → Historical Archive → "Run backup") so you
   can roll forward again if needed.

> **Publishing caution:** republishing can reprovision the production database from
> a development snapshot (this is exactly what caused the Aug 2026 data loss). Follow
> this procedure before every publish.
>
> ### Pre-publish safety procedure
>
> **Step 1 — Run the pre-publish check script**
>
> ```bash
> bash scripts/pre-publish-check.sh
> ```
>
> This reads `scripts/pre-publish-baseline.json` — a committed, authoritative
> row-count snapshot of the production database captured via Replit's managed
> read-only production connection on 2026-08-04T15:43:16Z — and prints the PITR
> recovery timestamp alongside the schema changes being applied.
>
> **Production baseline as of 2026-08-04T15:43:16Z** (from `scripts/pre-publish-baseline.json`):
> | Table | Count |
> |---|---|
> | websites | 235 |
> | audit_logs | 888 |
> | serp_rank_snapshots | 13,105 |
> | users | 2 |
> | backup_runs (completed) | 14 |
> | last backup at | 2026-06-15 02:00:00 UTC |
>
> **Step 2 — Verify the PITR restore point exists**
>
> PITR timestamp to restore to if the publish destroys data: **`2026-08-04T15:43:16Z`**
>
> To confirm Replit has a snapshot at or near this timestamp:
> 1. Open the **Database** pane → switch to **Production**
> 2. Open **Settings** → **Restore to point in time**
> 3. Confirm the timestamp `2026-08-04T15:43:16Z` is within the restore window
>
> If the publish destroys production data, restore as follows:
> ```
> Database pane → Production → Settings → Restore to point in time
>   Timestamp: 2026-08-04T15:43:16Z
>   → Confirm → wait for restore → restart the production deployment
> ```
>
> **Step 3 — Schema migration mechanism (Replit publish-time diff)**
>
> The schema changes below live in the Drizzle schema source
> (`lib/db/src/schema/backups.ts`) and were applied to the dev DB by the
> post-merge `pnpm --filter db push-force`. When you click Publish, Replit:
> 1. Introspects the dev DB schema
> 2. Diffs it against the production DB schema
> 3. Applies the resulting additive SQL **before new production instances start**
>
> Changes being applied (all additive — no drops, no renames):
> - `ALTER TABLE backup_runs ADD COLUMN storage_path TEXT`
> - `ALTER TABLE backup_runs ADD COLUMN integrity_checked_at TIMESTAMP`
> - `ALTER TABLE backup_runs ADD COLUMN integrity_ok BOOLEAN`
> - `ALTER TABLE backup_runs ADD COLUMN integrity_message TEXT`
> - `CREATE TABLE integrity_check_runs`
>
> Because the migration runs before the new instance starts, the schema columns
> are present when `ensureFreshBackup()` runs on startup.
>
> **Step 4 — First durable backup fires automatically on startup**
>
> `ensureFreshBackup()` runs on every production startup and hourly. Since the
> newest completed backup is from June 2026 (> 24 hours ago), the first production
> instance to start after publishing **immediately runs a full `pg_dump`**, uploads
> the verified dump to the private App Storage bucket, and records the `storage_path`
> in `backup_runs`. Load any page on the live site to wake the autoscale instance.
>
> **Post-publish verification** (within ~5 minutes of first traffic):
> ```sql
> -- Run in the Database pane → Production, or via the app's Historical Archive page
> SELECT id, status, storage_path, started_at
> FROM backup_runs
> WHERE storage_path IS NOT NULL
> ORDER BY started_at DESC
> LIMIT 1;
> ```
> A row with a non-null `storage_path` confirms durable backups are running.
>
> *Note on direct `pg_dump` from dev:* Replit network isolation means the dev
> container cannot open a direct `pg_dump` connection to the production database
> (the production DB is isolated to the production execution context). Replit's
> automatic PITR and the startup `ensureFreshBackup` are the safety mechanisms.

## Notes

- `pg_dump` / `pg_restore` are available on PATH in this environment.
- Ownership/privilege notices from `pg_restore` are benign here because we restore
  with `--no-owner --no-privileges`.
