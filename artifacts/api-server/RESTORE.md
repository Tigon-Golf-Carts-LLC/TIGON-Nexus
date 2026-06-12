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

## Restore procedure (tested)

> Verified end-to-end: a custom-format dump restored into a scratch database produced
> identical row counts to the live database (e.g. `websites=12`, `users=1`).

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
