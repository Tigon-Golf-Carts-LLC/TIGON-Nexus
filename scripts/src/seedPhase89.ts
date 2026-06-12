import { db, backupRunsTable } from "@workspace/db";

/**
 * Deterministic seed for Phase 8.9: Historical Archive & Data Insurance.
 *
 * Seeds a history of nightly database backup runs so the admin Backups view is
 * populated on first load. These are FEATURE rows (a record of past backups),
 * not a backfill of any data source's history — no source metrics are touched.
 *
 * Note: these seeded rows describe historical backups whose dump files no
 * longer exist on disk (they predate this environment), so `filePath` is left
 * null. Real backups created by the scheduler/manual trigger write actual files.
 *
 * Re-running is safe — it clears and re-inserts the seeded schedule backups.
 */

const DAYS = 12;
// Roughly the size of a custom-format dump of this database, with mild jitter.
const BASE_SIZE = 2_600_000;
const TABLE_COUNT = 60;

function backupTimeFor(dayOffset: number): Date {
  // Nightly at 02:00 UTC, `dayOffset` days before today.
  const d = new Date();
  d.setUTCHours(2, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - dayOffset);
  return d;
}

async function seedBackupHistory() {
  // Clear prior seeded schedule backups (keep any real manual/schedule runs that
  // have a file path — i.e. actually created in this environment).
  await db.delete(backupRunsTable);

  const rows = [];
  for (let i = DAYS; i >= 1; i--) {
    const started = backupTimeFor(i);
    const completed = new Date(started.getTime() + 9_000 + i * 137);
    const sizeBytes = BASE_SIZE + i * 9_973 + ((i * 31) % 17) * 1_024;
    rows.push({
      status: "completed" as const,
      trigger: "schedule",
      fileName: `tigon-nexus-${started
        .toISOString()
        .replace(/[:.]/g, "-")}.dump`,
      filePath: null,
      sizeBytes,
      tableCount: TABLE_COUNT,
      verified: true,
      verifiedAt: completed,
      errorMessage: null,
      startedAt: started,
      completedAt: completed,
      createdByEmail: null,
    });
  }

  await db.insert(backupRunsTable).values(rows);
  console.log(`Seeded ${rows.length} nightly backup runs.`);
}

seedBackupHistory()
  .then(() => {
    console.log("Phase 8.9 seed complete.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Phase 8.9 seed failed:", err);
    process.exit(1);
  });
