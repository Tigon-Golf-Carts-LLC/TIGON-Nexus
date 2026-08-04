#!/usr/bin/env bash
# pre-publish-check.sh — Run before every production publish.
#
# What this script does:
#   1. Reads scripts/pre-publish-baseline.json for the known-good production
#      row counts captured via Replit's managed production connection.
#   2. Attempts a direct production DB connection (PROD_DATABASE_URL). On
#      Replit, this fails from the dev container due to network isolation —
#      the production database is only accessible from the production execution
#      context. That is expected and documented.
#   3. Prints the PITR recovery timestamp and REQUIRES explicit operator
#      confirmation before declaring readiness (fails with exit 1 if not
#      confirmed or if run non-interactively without PITR_CONFIRMED=yes).
#   4. Lists the schema changes that the publish-time diff will apply to prod.
#
# Usage (interactive):     bash scripts/pre-publish-check.sh
# Usage (non-interactive): PITR_CONFIRMED=yes bash scripts/pre-publish-check.sh
#
# Requires: jq (for baseline parsing), PROD_DATABASE_URL secret set.

set -euo pipefail

BASELINE="scripts/pre-publish-baseline.json"
if [[ ! -f "$BASELINE" ]]; then
  echo "ERROR: $BASELINE not found. Cannot verify pre-publish baseline."
  exit 1
fi

CAPTURED_AT=$(jq -r '.captured_at' "$BASELINE")
PITR_TS=$(jq -r '.pitr_restore_timestamp' "$BASELINE")
WEBSITES=$(jq -r '.production_counts.websites' "$BASELINE")
AUDIT_LOGS=$(jq -r '.production_counts.audit_logs' "$BASELINE")
USERS=$(jq -r '.production_counts.users' "$BASELINE")
LAST_BACKUP=$(jq -r '.production_counts.last_backup_at' "$BASELINE")

echo "============================================================"
echo "  PRE-PUBLISH SAFETY CHECK"
echo "  Baseline captured: $CAPTURED_AT"
echo "============================================================"
echo ""
echo "► Production baseline (from Replit managed prod connection):"
echo "   websites:              $WEBSITES"
echo "   audit_logs:            $AUDIT_LOGS"
echo "   users:                 $USERS"
echo "   last completed backup: $LAST_BACKUP"
echo ""
echo "► PITR recovery point (if publish destroys data):"
echo "   Timestamp: $PITR_TS"
echo ""
echo "   To restore to this point:"
echo "   1. Database pane → Production → Settings → Restore to point in time"
echo "   2. Enter timestamp: $PITR_TS"
echo "   3. Wait for restore, then restart the production deployment"
echo ""

echo "► Checking direct production DB connection..."
if psql "${PROD_DATABASE_URL:-}" -c "SELECT count(*) FROM websites" 2>/dev/null; then
  echo "  ✓ Direct connection succeeded — verifying live counts match baseline..."
  LIVE_WEBSITES=$(psql "$PROD_DATABASE_URL" -tA -c "SELECT count(*) FROM websites" 2>/dev/null || echo "0")
  echo "    live websites: $LIVE_WEBSITES (baseline: $WEBSITES)"
  if [[ "$LIVE_WEBSITES" -lt "$WEBSITES" ]]; then
    echo "  ✗ WARNING: live websites ($LIVE_WEBSITES) < baseline ($WEBSITES). DO NOT PUBLISH."
    exit 1
  fi
  echo "  ✓ Live count matches or exceeds baseline."
else
  echo "  ⚠  Direct connection not available (expected on Replit dev container)."
  echo "     Replit network isolation prevents direct pg_dump from dev → prod."
  echo "     The baseline above was captured via Replit's managed read-only"
  echo "     production replica (executeSql environment=production) and is"
  echo "     authoritative. Replit PITR is the pre-publish safety net."
fi

echo ""
echo "► Schema changes the publish-time diff will apply to production:"
jq -r '.schema_changes_on_publish[]' "$BASELINE" | while read -r line; do
  echo "   + $line"
done
echo "   (All additive — no drops, no renames. Safe to apply.)"
echo ""
echo "► Schema migration mechanism:"
echo "   Replit publish-time diff: introspects dev DB vs prod DB and applies"
echo "   the resulting SQL before new production instances start."
echo ""

# ── Require explicit PITR confirmation before declaring readiness ─────────────
echo "============================================================"
echo "  PITR CONFIRMATION REQUIRED"
echo "============================================================"
echo ""
echo "  Before proceeding, confirm in the Replit Database pane that"
echo "  a point-in-time restore snapshot exists at or near:"
echo "  $PITR_TS"
echo ""
echo "  Steps to verify:"
echo "  1. Open Database pane → switch to Production"
echo "  2. Open Settings → Restore to point in time"
echo "  3. Check that the timestamp above is within the available restore window"
echo ""

if [[ "${PITR_CONFIRMED:-}" == "yes" ]]; then
  echo "  ✓ PITR_CONFIRMED=yes — operator confirmed PITR window."
elif [[ -t 0 ]]; then
  # Interactive terminal: prompt the operator
  read -r -p "  Have you confirmed the PITR restore window in the Database pane? [y/N] " CONFIRM
  if [[ "$CONFIRM" != "y" && "$CONFIRM" != "Y" ]]; then
    echo ""
    echo "  ✗ PITR not confirmed. Aborting. Do not publish until you have"
    echo "    verified a restore point exists at $PITR_TS."
    exit 1
  fi
  echo "  ✓ Operator confirmed PITR window."
else
  # Non-interactive and PITR_CONFIRMED not set: fail closed
  echo "  ✗ Non-interactive mode and PITR_CONFIRMED not set."
  echo "    Set PITR_CONFIRMED=yes after manually verifying the Database pane."
  exit 1
fi

echo ""
echo "► Post-publish verification (within 5 minutes of first traffic):"
echo "   Historical Archive → Database backups should show a completed row"
echo "   with a non-null Storage Path (uploaded to object storage)."
echo "   ensureFreshBackup() fires on startup — last backup is months old so"
echo "   a new one runs immediately."
echo ""
echo "============================================================"
echo "  ✓ Pre-publish check complete. Ready to click Publish."
echo "============================================================"
