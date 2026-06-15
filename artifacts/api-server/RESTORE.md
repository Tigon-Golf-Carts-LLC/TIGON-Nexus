# Database Backup & Restore Runbook

TIGON Nexus runs **real** PostgreSQL backups (custom-format `pg_dump`), not simulated
ones. This document describes how backups are produced and the **tested** procedure
for restoring one.

## Backups

- **Schedule:** nightly at 02:00 UTC (cron in `artifacts/api-server/src/index.ts`).
- **On demand:** admins can trigger a run from **Historical Archive** (`/archive`)
  → "Run backup", or `POST /api/backups/run` (admin only).
- **Format:** PostgreSQL custom format (`pg_dump -Fc`), written to `BACKUP_DIR`
  (defaults to `<repo>/.backups`, gitignored). Override with the `BACKUP_DIR` env var.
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

## Notes

- `pg_dump` / `pg_restore` are available on PATH in this environment.
- Ownership/privilege notices from `pg_restore` are benign here because we restore
  with `--no-owner --no-privileges`.
