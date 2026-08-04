import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  db,
  backupRunsTable,
  integrityCheckRunsTable,
  appSettingsTable,
  type BackupRun,
  type IntegrityCheckRun,
} from "@workspace/db";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
} from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import {
  backupStorageEnabled,
  deleteBackupFromStorage,
  downloadBackupFromStorage,
  uploadBackupToStorage,
} from "./backupStorage";
import { createAlert, resolveAlertsByDedupeKey } from "./alertService";
import { logger } from "./logger";

const execFileAsync = promisify(execFile);

// Local directory for backup artifacts (gitignored). Override with BACKUP_DIR.
export const BACKUP_DIR =
  process.env.BACKUP_DIR ?? path.join(process.cwd(), ".backups");

// Number of most-recent completed backups to retain on disk.
const RETENTION_COUNT = 14;

export const BACKUP_SCHEDULE = "Daily at 02:00 UTC";

export type BackupTrigger = "schedule" | "manual" | "seed";

interface RunBackupArgs {
  trigger: BackupTrigger;
  actorUserId?: number | null;
  actorEmail?: string | null;
}

function timestampSlug(d: Date): string {
  return d.toISOString().replace(/[:.]/g, "-");
}

async function pruneOldBackups(): Promise<void> {
  const completed = await db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.status, "completed"))
    .orderBy(desc(backupRunsTable.startedAt));

  const stale = completed.slice(RETENTION_COUNT);
  if (stale.length === 0) return;

  for (const row of stale) {
    if (row.filePath) {
      try {
        await fs.unlink(row.filePath);
      } catch (err) {
        logger.warn({ err, file: row.filePath }, "Failed to unlink old backup");
      }
    }
    if (row.storagePath) {
      try {
        await deleteBackupFromStorage(row.storagePath);
      } catch (err) {
        logger.warn(
          { err, storagePath: row.storagePath },
          "Failed to delete old backup from object storage",
        );
      }
    }
  }
  await db.delete(backupRunsTable).where(
    inArray(
      backupRunsTable.id,
      stale.map((r) => r.id),
    ),
  );
}

/**
 * Run a real database backup via pg_dump (custom format), then verify the
 * archive is readable via `pg_restore --list`. The run is recorded in
 * backup_runs throughout (running → completed/failed). Best-effort: failures
 * are recorded, never thrown, so the cron/route caller stays clean.
 */
export async function runBackup(args: RunBackupArgs): Promise<BackupRun> {
  const databaseUrl = process.env.DATABASE_URL;
  await fs.mkdir(BACKUP_DIR, { recursive: true });

  const fileName = `tigon-nexus-${timestampSlug(new Date())}.dump`;
  const filePath = path.join(BACKUP_DIR, fileName);

  const [run] = await db
    .insert(backupRunsTable)
    .values({
      status: "running",
      trigger: args.trigger,
      fileName,
      filePath,
      createdByEmail: args.actorEmail ?? null,
    })
    .returning();

  const id = run!.id;

  try {
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is not set");
    }

    await execFileAsync(
      "pg_dump",
      [
        "-Fc",
        "--no-owner",
        "--no-privileges",
        "-f",
        filePath,
        databaseUrl,
      ],
      { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 },
    );

    const stat = await fs.stat(filePath);

    // Verify the archive is readable and count its table-data entries.
    const { stdout } = await execFileAsync("pg_restore", ["-l", filePath], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    });
    const tableCount = stdout
      .split("\n")
      .filter((line) => line.includes("TABLE DATA")).length;

    // Upload the verified dump to durable object storage. The local disk is
    // ephemeral in production, so a backup that only exists locally is not
    // real data insurance. A failed upload does NOT discard the (verified)
    // local dump, but it raises a critical alert so it never fails silently.
    let storagePath: string | null = null;
    if (backupStorageEnabled()) {
      try {
        storagePath = await uploadBackupToStorage(filePath, fileName, stat.size);
      } catch (uploadErr) {
        logger.error({ err: uploadErr, id }, "Backup upload to object storage failed");
        await createAlert({
          type: "backup_integrity",
          severity: "critical",
          title: "Backup not stored durably",
          message: `Backup #${id} was created and verified locally, but uploading it to object storage failed: ${uploadErr instanceof Error ? uploadErr.message : String(uploadErr)}. The dump only exists on ephemeral disk and will NOT survive a redeploy.`,
          dedupeKey: "backup_storage_upload_failed",
        });
      }
    } else {
      logger.warn(
        { id },
        "Object storage not configured (PRIVATE_OBJECT_DIR unset or uploads disabled); backup is local-only",
      );
    }

    const now = new Date();
    const [updated] = await db
      .update(backupRunsTable)
      .set({
        status: "completed",
        sizeBytes: stat.size,
        tableCount,
        storagePath,
        verified: true,
        verifiedAt: now,
        completedAt: now,
      })
      .where(eq(backupRunsTable.id, id))
      .returning();

    await pruneOldBackups();

    // A fresh durable backup clears any open staleness alert so it stops
    // re-firing once the outage is over. Best-effort: never fail the backup.
    if (storagePath) {
      try {
        await resolveAlertsByDedupeKey(
          BACKUP_STALE_DEDUPE_KEY,
          `durable backup #${id} completed`,
        );
      } catch (err) {
        logger.warn({ err, id }, "Failed to auto-resolve backup staleness alert");
      }
    }

    await writeAuditLog({
      actorUserId: args.actorUserId ?? null,
      actorEmail: args.actorEmail ?? null,
      action: "backup.completed",
      entityType: "backup",
      entityId: id,
      summary: `Database backup completed (${tableCount} tables, ${stat.size} bytes, ${args.trigger}${storagePath ? ", durable" : ", local-only"})`,
      metadata: { fileName, trigger: args.trigger, storagePath },
    });

    return updated!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, id }, "Database backup failed");
    // Clean up any partial dump file.
    try {
      await fs.unlink(filePath);
    } catch {
      // ignore
    }
    const [failed] = await db
      .update(backupRunsTable)
      .set({
        status: "failed",
        errorMessage: message,
        completedAt: new Date(),
      })
      .where(eq(backupRunsTable.id, id))
      .returning();

    await writeAuditLog({
      actorUserId: args.actorUserId ?? null,
      actorEmail: args.actorEmail ?? null,
      action: "backup.failed",
      entityType: "backup",
      entityId: id,
      summary: `Database backup failed (${args.trigger}): ${message}`,
      metadata: { trigger: args.trigger },
    });

    return failed!;
  }
}

// How stale the newest completed backup may be before the catch-up check
// forces a fresh run (production autoscale instances sleep through the 02:00
// cron when there is no traffic, so the fixed schedule alone is not enough).
const MAX_BACKUP_AGE_MS = 24 * 60 * 60 * 1000;
// Consider a "running" row started within this window as still in flight.
const RUNNING_GRACE_MS = 15 * 60 * 1000;

/**
 * Run a backup if the newest completed one is older than 24h (or none exists)
 * and no backup is currently in flight. Called on server startup and from an
 * hourly cron tick, this guarantees at least one backup per active day even on
 * autoscale, where the process may not be alive at the fixed 02:00 UTC slot.
 */
export async function ensureFreshBackup(): Promise<BackupRun | null> {
  const [latestCompleted] = await db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.status, "completed"))
    .orderBy(desc(backupRunsTable.startedAt))
    .limit(1);

  const completedAt = latestCompleted?.completedAt
    ? new Date(latestCompleted.completedAt).getTime()
    : null;
  if (completedAt !== null && Date.now() - completedAt < MAX_BACKUP_AGE_MS) {
    return null; // fresh enough
  }

  const [running] = await db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.status, "running"))
    .orderBy(desc(backupRunsTable.startedAt))
    .limit(1);
  if (
    running?.startedAt &&
    Date.now() - new Date(running.startedAt).getTime() < RUNNING_GRACE_MS
  ) {
    return null; // another instance/tick is already on it
  }

  logger.info(
    { lastCompletedAt: completedAt ? new Date(completedAt).toISOString() : null },
    "No backup in the last 24h — running catch-up backup",
  );
  return runBackup({ trigger: "schedule" });
}

// ── Backup staleness watchdog ────────────────────────────────────────────────

// How long production may go without a DURABLE backup (completed run with a
// non-null storagePath, i.e. safely in object storage) before the team is
// alerted. The catch-up scheduler targets one backup per active day, so 48h
// of silence means backups are failing or the app has had zero traffic.
export const BACKUP_STALENESS_THRESHOLD_MS = 48 * 60 * 60 * 1000;
export const BACKUP_STALE_DEDUPE_KEY = "backup_stale";

export interface BackupStalenessResult {
  stale: boolean;
  lastDurableAt: string | null;
  alerted: boolean;
  resolved: number;
}

/**
 * Staleness watchdog: raise a critical, deduped `backup_integrity` alert when
 * no durable backup (completed + uploaded to object storage) exists within the
 * last 48h, and auto-resolve the alert once a fresh durable backup appears.
 * Called from the hourly catch-up tick after ensureFreshBackup so the alert
 * only fires when the catch-up path itself keeps failing (or never runs).
 * Best-effort: never throws to the cron caller.
 */
export async function checkBackupStaleness(
  now: Date = new Date(),
): Promise<BackupStalenessResult> {
  try {
    const [latestDurable] = await db
      .select()
      .from(backupRunsTable)
      .where(
        and(
          eq(backupRunsTable.status, "completed"),
          isNotNull(backupRunsTable.storagePath),
        ),
      )
      .orderBy(desc(backupRunsTable.startedAt))
      .limit(1);

    const completedAt = latestDurable?.completedAt
      ? new Date(latestDurable.completedAt)
      : null;
    const lastDurableAt = completedAt ? completedAt.toISOString() : null;
    const stale =
      completedAt == null ||
      now.getTime() - completedAt.getTime() >= BACKUP_STALENESS_THRESHOLD_MS;

    if (!stale) {
      // Fresh durable backup exists — clear any open staleness alert.
      const resolved = await resolveAlertsByDedupeKey(
        BACKUP_STALE_DEDUPE_KEY,
        "a fresh durable backup exists",
      );
      return { stale: false, lastDurableAt, alerted: false, resolved };
    }

    const ageHours = completedAt
      ? Math.floor((now.getTime() - completedAt.getTime()) / 3_600_000)
      : null;
    const alert = await createAlert({
      type: "backup_integrity",
      severity: "critical",
      title: "No durable backup in the last 48 hours",
      message:
        completedAt == null
          ? "No completed backup has ever been uploaded to object storage. Backups may be failing or object storage may be misconfigured — production data currently has no durable insurance."
          : `The newest durable backup was completed ${ageHours}h ago (${lastDurableAt}). Backups have either been failing or not running — investigate the backup pipeline before data insurance lapses further.`,
      payload: { lastDurableAt, thresholdHours: 48 },
      dedupeKey: BACKUP_STALE_DEDUPE_KEY,
    });
    return { stale: true, lastDurableAt, alerted: alert != null, resolved: 0 };
  } catch (err) {
    logger.error({ err }, "Backup staleness check failed");
    return { stale: false, lastDurableAt: null, alerted: false, resolved: 0 };
  }
}

// ── Errors surfaced to route handlers ────────────────────────────────────────

export class BackupError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "BackupError";
  }
}

/**
 * Look up a completed backup run and confirm its dump file is present on disk.
 * Throws a BackupError (404/409) when the run is missing, not completed, or the
 * file is gone. Used by the download and verify/restore routes.
 */
export async function getBackupFile(
  id: number,
): Promise<{ run: BackupRun; filePath: string; fileName: string }> {
  const run = await db.query.backupRunsTable.findFirst({
    where: eq(backupRunsTable.id, id),
  });
  if (!run) {
    throw new BackupError("Backup not found", 404);
  }
  if (run.status !== "completed" || !run.filePath) {
    throw new BackupError("Backup is not available for download", 409);
  }
  try {
    await fs.access(run.filePath);
  } catch {
    // Local disk is ephemeral (autoscale instances). If a durable copy exists
    // in object storage, re-materialize it on disk transparently.
    if (run.storagePath && backupStorageEnabled()) {
      try {
        await fs.mkdir(path.dirname(run.filePath), { recursive: true });
        await downloadBackupFromStorage(run.storagePath, run.filePath);
        logger.info(
          { id, storagePath: run.storagePath },
          "Backup re-downloaded from object storage",
        );
      } catch (err) {
        logger.error(
          { err, id, storagePath: run.storagePath },
          "Failed to download backup from object storage",
        );
        throw new BackupError(
          "Backup file is not on disk and could not be fetched from object storage",
          410,
        );
      }
    } else {
      throw new BackupError("Backup file is no longer on disk", 410);
    }
  }
  return {
    run,
    filePath: run.filePath,
    fileName: run.fileName ?? path.basename(run.filePath),
  };
}

export interface BackupVerifyResult {
  id: number;
  verified: boolean;
  status: BackupRun["status"];
  tableCount: number;
  sizeBytes: number;
  verifiedAt: string;
}

/**
 * Re-validate an existing backup by re-running `pg_restore -l` against its dump
 * file, recounting TABLE DATA entries, and refreshing verified/verifiedAt and
 * sizeBytes on the run. Throws BackupError if the archive is unreadable.
 */
export async function verifyBackup(
  id: number,
  actor: { userId?: number | null; email?: string | null },
): Promise<BackupVerifyResult> {
  const { filePath } = await getBackupFile(id);

  let tableCount: number;
  let size: number;
  try {
    const stat = await fs.stat(filePath);
    size = stat.size;
    const { stdout } = await execFileAsync("pg_restore", ["-l", filePath], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    });
    tableCount = stdout
      .split("\n")
      .filter((line) => line.includes("TABLE DATA")).length;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new BackupError(`Archive failed verification: ${message}`, 422);
  }

  const now = new Date();
  const [updated] = await db
    .update(backupRunsTable)
    .set({
      verified: true,
      verifiedAt: now,
      tableCount,
      sizeBytes: size,
    })
    .where(eq(backupRunsTable.id, id))
    .returning();

  await writeAuditLog({
    actorUserId: actor.userId ?? null,
    actorEmail: actor.email ?? null,
    action: "backup.verified",
    entityType: "backup",
    entityId: id,
    summary: `Backup re-verified (${tableCount} tables readable)`,
    metadata: { tableCount },
  });

  return {
    id,
    verified: true,
    status: updated!.status,
    tableCount,
    sizeBytes: size,
    verifiedAt: now.toISOString(),
  };
}

export interface RestoreCheckTable {
  table: string;
  liveCount: number;
  restoredCount: number;
  match: boolean;
}

export interface RestoreCheckResult {
  id: number;
  ok: boolean;
  scratchDb: string;
  durationMs: number;
  tables: RestoreCheckTable[];
  mismatchCount: number;
  message: string;
  // True when the restore + row-count comparison ran to completion.
  completed: boolean;
  // True when the check could not run because the environment forbids the
  // scratch-DB step (e.g. CREATE DATABASE not permitted) — this is NOT a backup
  // integrity failure, just an inconclusive result.
  environmentLimited: boolean;
  // Number of tables that are populated live but came back EMPTY from the
  // restored archive — a genuine "data missing from the backup" regression
  // (distinct from the expected row drift when live data changed since backup).
  regressionCount: number;
  // Tri-state integrity verdict: true=passed, false=failed, null=inconclusive.
  integrityOk: boolean | null;
}

function scratchUrlFrom(databaseUrl: string, dbName: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

async function tableCounts(
  connStr: string,
  tables: string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (tables.length === 0) return result;
  const union = tables
    .map(
      (t) =>
        `SELECT '${t}' AS t, count(*)::bigint AS c FROM "${t.replace(/"/g, '""')}"`,
    )
    .join(" UNION ALL ");
  const { stdout } = await execFileAsync(
    "psql",
    [connStr, "-tA", "-F", "\t", "-c", union],
    { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
  );
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [name, count] = trimmed.split("\t");
    if (name != null && count != null) {
      result.set(name, Number(count));
    }
  }
  return result;
}

/**
 * Guarded smoke restore: restore a chosen backup into a throwaway scratch
 * database, compare row counts of every public table against the live DB, then
 * drop the scratch DB. Never touches live data. Returns a structured result;
 * environment limitations (e.g. CREATE DATABASE not permitted) surface as
 * ok:false rather than throwing, so the admin UI can show the reason.
 */
export async function restoreBackupCheck(
  id: number,
  actor: { userId?: number | null; email?: string | null },
): Promise<RestoreCheckResult> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new BackupError("DATABASE_URL is not set", 500);
  }
  const { filePath } = await getBackupFile(id);

  const scratchDb = `tigon_restore_check_${id}_${Date.now()}`;
  const scratchUrl = scratchUrlFrom(databaseUrl, scratchDb);
  const started = Date.now();

  let created = false;
  try {
    // Create the scratch database (autocommit; CREATE DATABASE can't run in a tx).
    await execFileAsync(
      "psql",
      [databaseUrl, "-v", "ON_ERROR_STOP=1", "-c", `CREATE DATABASE "${scratchDb}"`],
      { timeout: 30_000 },
    );
    created = true;

    // Restore the dump into the scratch DB.
    await execFileAsync(
      "pg_restore",
      ["--no-owner", "--no-privileges", "-d", scratchUrl, filePath],
      { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 },
    );

    // List public tables from the restored DB and compare counts to live.
    const { stdout: tableList } = await execFileAsync(
      "psql",
      [
        scratchUrl,
        "-tA",
        "-c",
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      ],
      { timeout: 30_000 },
    );
    const tables = tableList
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const [liveCounts, restoredCounts] = await Promise.all([
      tableCounts(databaseUrl, tables),
      tableCounts(scratchUrl, tables),
    ]);

    const rows: RestoreCheckTable[] = tables.map((t) => {
      const liveCount = liveCounts.get(t) ?? 0;
      const restoredCount = restoredCounts.get(t) ?? 0;
      return { table: t, liveCount, restoredCount, match: liveCount === restoredCount };
    });
    const mismatchCount = rows.filter((r) => !r.match).length;
    const ok = mismatchCount === 0;
    // A genuine integrity regression: a table populated live but entirely empty
    // in the restored archive (data missing from the backup). Plain row-count
    // drift (restored < live but still populated) is EXPECTED when live data
    // changed since the backup and is NOT treated as a failure.
    const regressionCount = rows.filter(
      (r) => r.restoredCount === 0 && r.liveCount > 0,
    ).length;
    const integrityOk = regressionCount === 0;
    const durationMs = Date.now() - started;

    const message = ok
      ? `Restored ${rows.length} tables into a scratch database; all row counts matched live.`
      : `Restored into a scratch database, but ${mismatchCount} table(s) had row-count differences (expected if live data changed since the backup).`;

    await writeAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: actor.email ?? null,
      action: "backup.restore_check",
      entityType: "backup",
      entityId: id,
      summary: ok
        ? `Restore smoke test passed (${rows.length} tables matched)`
        : `Restore smoke test found ${mismatchCount} row-count mismatch(es)`,
      metadata: { tables: rows.length, mismatchCount, regressionCount },
    });

    await persistIntegrityResult(id, integrityOk, message);

    return {
      id,
      ok,
      scratchDb,
      durationMs,
      tables: rows,
      mismatchCount,
      message,
      completed: true,
      environmentLimited: false,
      regressionCount,
      integrityOk,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, id, scratchDb }, "Restore smoke test failed");
    // If the scratch DB was never created, the environment forbids the check
    // (e.g. CREATE DATABASE not permitted) — inconclusive, not an integrity
    // failure. If it WAS created but the restore/compare then failed, the
    // archive is genuinely unrestorable — a real failure.
    const environmentLimited = !created;
    const integrityOk = environmentLimited ? null : false;
    const resultMessage = environmentLimited
      ? `Restore smoke test could not run in this environment: ${message}`
      : `Restore smoke test FAILED — the archive could not be restored: ${message}`;

    await writeAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: actor.email ?? null,
      action: "backup.restore_check",
      entityType: "backup",
      entityId: id,
      summary: environmentLimited
        ? `Restore smoke test could not run (environment limited): ${message}`
        : `Restore smoke test could not complete: ${message}`,
      metadata: { error: message, environmentLimited },
    });

    await persistIntegrityResult(id, integrityOk, resultMessage);

    return {
      id,
      ok: false,
      scratchDb,
      durationMs: Date.now() - started,
      tables: [],
      mismatchCount: 0,
      message: resultMessage,
      completed: false,
      environmentLimited,
      regressionCount: 0,
      integrityOk,
    };
  } finally {
    if (created) {
      try {
        await execFileAsync(
          "psql",
          [databaseUrl, "-c", `DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`],
          { timeout: 30_000 },
        );
      } catch (err) {
        logger.warn({ err, scratchDb }, "Failed to drop scratch restore DB");
      }
    }
  }
}

/**
 * Persist the latest restore-integrity verdict onto a backup row so the admin
 * Backups UI can show "last integrity check" per file. integrityOk is tri-state
 * (true=passed, false=failed, null=inconclusive/environment-limited).
 */
async function persistIntegrityResult(
  id: number,
  integrityOk: boolean | null,
  message: string,
): Promise<void> {
  try {
    await db
      .update(backupRunsTable)
      .set({
        integrityCheckedAt: new Date(),
        integrityOk,
        integrityMessage: message,
      })
      .where(eq(backupRunsTable.id, id));
  } catch (err) {
    logger.warn({ err, id }, "Failed to persist backup integrity result");
  }
}

// ── Integrity-check cadence (admin-configurable) ─────────────────────────────

/** How often the scheduled restore-integrity check runs. */
export type IntegrityCadence = "off" | "daily" | "weekly";

export const INTEGRITY_CADENCES: readonly IntegrityCadence[] = [
  "off",
  "daily",
  "weekly",
];

export const DEFAULT_INTEGRITY_CADENCE: IntegrityCadence = "weekly";

// app_settings key holding the cadence. Stored as a plain (non-secret) string
// in the value column — unlike Slack/UTM settings this is not sensitive.
const INTEGRITY_CADENCE_KEY = "backup_integrity_cadence";

function isIntegrityCadence(v: unknown): v is IntegrityCadence {
  return typeof v === "string" && (INTEGRITY_CADENCES as readonly string[]).includes(v);
}

/** Read the configured integrity-check cadence (defaults to weekly). */
export async function getIntegrityCadence(): Promise<IntegrityCadence> {
  try {
    const row = await db.query.appSettingsTable.findFirst({
      where: eq(appSettingsTable.key, INTEGRITY_CADENCE_KEY),
    });
    const value = row?.valueEncrypted;
    return isIntegrityCadence(value) ? value : DEFAULT_INTEGRITY_CADENCE;
  } catch (err) {
    logger.warn({ err }, "Failed to read integrity cadence; using default");
    return DEFAULT_INTEGRITY_CADENCE;
  }
}

/** Persist a new integrity-check cadence (admin only). */
export async function setIntegrityCadence(
  cadence: IntegrityCadence,
  actor: { userId?: number | null; email?: string | null },
): Promise<IntegrityCadence> {
  const existing = await db.query.appSettingsTable.findFirst({
    where: eq(appSettingsTable.key, INTEGRITY_CADENCE_KEY),
  });
  if (existing) {
    await db
      .update(appSettingsTable)
      .set({
        valueEncrypted: cadence,
        updatedByUserId: actor.userId ?? null,
        updatedAt: new Date(),
      })
      .where(eq(appSettingsTable.key, INTEGRITY_CADENCE_KEY));
  } else {
    await db.insert(appSettingsTable).values({
      key: INTEGRITY_CADENCE_KEY,
      valueEncrypted: cadence,
      updatedByUserId: actor.userId ?? null,
    });
  }

  await writeAuditLog({
    actorUserId: actor.userId ?? null,
    actorEmail: actor.email ?? null,
    action: "backup.integrity_schedule_updated",
    entityType: "backup",
    entityId: null,
    summary: `Backup integrity-check cadence set to ${cadence}`,
    metadata: { cadence },
  });

  return cadence;
}

/** Human-readable label for a cadence (used in the Backups overview). */
export function integrityScheduleLabel(cadence: IntegrityCadence): string {
  switch (cadence) {
    case "off":
      return "Off";
    case "daily":
      return "Daily at 03:00 UTC";
    case "weekly":
      return "Weekly (Sundays 03:00 UTC)";
  }
}

/**
 * Decide whether the scheduled integrity check should run on this daily tick.
 * The cron fires every day at 03:00 UTC; this gate honors the configured
 * cadence: "off" never runs, "daily" always runs, "weekly" runs only on Sunday.
 */
export function shouldRunIntegrityCheckNow(
  cadence: IntegrityCadence,
  now: Date = new Date(),
): boolean {
  if (cadence === "off") return false;
  if (cadence === "daily") return true;
  return now.getUTCDay() === 0; // weekly → Sundays (UTC)
}

export interface ScheduledIntegrityResult {
  ran: boolean;
  backupId: number | null;
  integrityOk: boolean | null;
  alerted: boolean;
  message: string;
}

/**
 * Raise the critical `backup_integrity` alert for a failed scheduled check.
 * Returns true if a new alert was created (createAlert dedupes and returns null
 * when an open duplicate already exists). Shared by both failure paths: a
 * completed-but-failed restore and a restore that threw before it could run.
 */
async function raiseBackupIntegrityAlert(
  target: { id: number; fileName: string | null },
  detail: string,
  triggeredBy: string,
  actor: { userId?: number | null; email?: string | null },
  payloadExtra?: Record<string, unknown>,
): Promise<boolean> {
  const alert = await createAlert(
    {
      type: "backup_integrity",
      severity: "critical",
      title: `Backup integrity check failed (#${target.id})`,
      message: `The scheduled restore smoke test on the latest database backup${target.fileName ? ` (${target.fileName})` : ""} failed: ${detail}. Investigate the backup pipeline — data insurance may be compromised.`,
      payload: {
        backupId: target.id,
        fileName: target.fileName,
        triggeredBy,
        ...payloadExtra,
      },
      dedupeKey: `backup_integrity:${target.id}`,
    },
    actor,
  );
  return alert != null;
}

/**
 * Append one row to the integrity-check history. Best-effort: a logging failure
 * must never break the check itself, so swallow + log.
 */
async function recordIntegrityHistory(
  triggeredBy: string,
  result: ScheduledIntegrityResult,
): Promise<void> {
  try {
    await db.insert(integrityCheckRunsTable).values({
      backupId: result.backupId,
      ran: result.ran,
      integrityOk: result.integrityOk,
      alerted: result.alerted,
      triggeredBy,
      message: result.message,
    });
  } catch (err) {
    logger.warn({ err }, "Failed to record integrity-check history");
  }
}

/**
 * Scheduled backup-integrity check: run the guarded scratch-DB restore smoke
 * test against the most recent completed backup. A definite failure raises a
 * `backup_integrity` alert via the existing alerting system. Two failure modes
 * alert: (1) the restore ran but a live table came back empty (integrityOk ===
 * false), and (2) the restore could not even be attempted — e.g. the dump file
 * is missing/unreadable, which makes `restoreBackupCheck` throw. Only genuinely
 * inconclusive results (environment limits, e.g. CREATE DATABASE not permitted)
 * and passes never alert. Always best-effort: never throws to the cron caller.
 */
export async function runScheduledIntegrityCheck(opts?: {
  triggeredBy?: string;
  actor?: { userId?: number | null; email?: string | null };
}): Promise<ScheduledIntegrityResult> {
  const triggeredBy = opts?.triggeredBy ?? "schedule";
  const actor = opts?.actor ?? {};

  // Pick the newest completed backup that still has a dump file on disk.
  const newest = await db
    .select()
    .from(backupRunsTable)
    .where(eq(backupRunsTable.status, "completed"))
    .orderBy(desc(backupRunsTable.startedAt))
    .limit(1);
  const target = newest[0];

  if (!target) {
    logger.info("Scheduled integrity check skipped — no completed backup found");
    const noTargetResult: ScheduledIntegrityResult = {
      ran: false,
      backupId: null,
      integrityOk: null,
      alerted: false,
      message: "No completed backup available to check.",
    };
    await recordIntegrityHistory(triggeredBy, noTargetResult);
    return noTargetResult;
  }

  let result: RestoreCheckResult;
  try {
    result = await restoreBackupCheck(target.id, actor);
  } catch (err) {
    // A thrown error means the restore could not even be attempted at the
    // precondition level (e.g. the dump file is missing/unreadable on disk).
    // That is a genuine data-insurance failure, NOT an inconclusive result, so
    // persist a failure verdict and raise the alert.
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, id: target.id }, "Scheduled integrity check failed before restore");
    const failMessage = `Restore smoke test FAILED — the backup could not be restored: ${message}`;
    await persistIntegrityResult(target.id, false, failMessage);
    const alerted = await raiseBackupIntegrityAlert(
      target,
      "the backup could not be restored (its dump file may be missing or unreadable)",
      triggeredBy,
      actor,
      { error: message },
    );
    await writeAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: actor.email ?? null,
      action: "backup.integrity_check",
      entityType: "backup",
      entityId: target.id,
      summary: `Scheduled integrity check (${triggeredBy}) FAILED for backup #${target.id}: ${message}`,
      metadata: { triggeredBy, integrityOk: false, alerted, error: message },
    });
    const threwResult: ScheduledIntegrityResult = {
      ran: true,
      backupId: target.id,
      integrityOk: false,
      alerted,
      message: failMessage,
    };
    await recordIntegrityHistory(triggeredBy, threwResult);
    return threwResult;
  }

  let alerted = false;
  // Only a definite failure raises an alert. Expected row drift (integrityOk
  // true) and inconclusive/environment-limited runs (null) never do.
  if (result.integrityOk === false) {
    const detail = result.completed
      ? `${result.regressionCount} table(s) restored empty despite holding live data`
      : "the archive could not be restored into a scratch database";
    alerted = await raiseBackupIntegrityAlert(target, detail, triggeredBy, actor, {
      completed: result.completed,
      regressionCount: result.regressionCount,
    });
  }

  await writeAuditLog({
    actorUserId: actor.userId ?? null,
    actorEmail: actor.email ?? null,
    action: "backup.integrity_check",
    entityType: "backup",
    entityId: target.id,
    summary:
      result.integrityOk === true
        ? `Scheduled integrity check (${triggeredBy}) passed for backup #${target.id}`
        : result.integrityOk === false
          ? `Scheduled integrity check (${triggeredBy}) FAILED for backup #${target.id}`
          : `Scheduled integrity check (${triggeredBy}) inconclusive for backup #${target.id}`,
    metadata: { triggeredBy, integrityOk: result.integrityOk, alerted },
  });

  const finalResult: ScheduledIntegrityResult = {
    ran: true,
    backupId: target.id,
    integrityOk: result.integrityOk,
    alerted,
    message: result.message,
  };
  await recordIntegrityHistory(triggeredBy, finalResult);
  return finalResult;
}

export interface IntegrityHistoryEntry {
  id: number;
  backupId: number | null;
  ran: boolean;
  integrityOk: boolean | null;
  alerted: boolean;
  triggeredBy: string;
  message: string;
  createdAt: string;
}

export interface BackupOverview {
  schedule: string;
  integrityCheckSchedule: string;
  integrityCadence: IntegrityCadence;
  backupDir: string;
  lastBackupAt: string | null;
  lastVerifiedAt: string | null;
  totalBackups: number;
  totalSizeBytes: number;
  runs: BackupRun[];
  integrityHistory: IntegrityHistoryEntry[];
}

function formatIntegrityHistory(row: IntegrityCheckRun): IntegrityHistoryEntry {
  return {
    id: row.id,
    backupId: row.backupId,
    ran: row.ran,
    integrityOk: row.integrityOk,
    alerted: row.alerted,
    triggeredBy: row.triggeredBy,
    message: row.message,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export async function getBackupOverview(limit = 30): Promise<BackupOverview> {
  const [runs, cadence, history] = await Promise.all([
    db
      .select()
      .from(backupRunsTable)
      .orderBy(desc(backupRunsTable.startedAt))
      .limit(limit),
    getIntegrityCadence(),
    db
      .select()
      .from(integrityCheckRunsTable)
      .orderBy(desc(integrityCheckRunsTable.createdAt))
      .limit(20),
  ]);

  const completed = runs.filter((r) => r.status === "completed");
  const lastCompleted = completed[0] ?? null;

  return {
    schedule: BACKUP_SCHEDULE,
    integrityCheckSchedule: integrityScheduleLabel(cadence),
    integrityCadence: cadence,
    backupDir: BACKUP_DIR,
    lastBackupAt: lastCompleted?.completedAt
      ? new Date(lastCompleted.completedAt).toISOString()
      : null,
    lastVerifiedAt: lastCompleted?.verifiedAt
      ? new Date(lastCompleted.verifiedAt).toISOString()
      : null,
    totalBackups: completed.length,
    totalSizeBytes: completed.reduce((acc, r) => acc + (r.sizeBytes ?? 0), 0),
    runs,
    integrityHistory: history.map(formatIntegrityHistory),
  };
}

export type IntegrityOutcome = "passed" | "failed" | "inconclusive" | "skipped";

export const INTEGRITY_OUTCOMES = [
  "passed",
  "failed",
  "inconclusive",
  "skipped",
] as const;

export interface IntegrityHistoryQuery {
  from?: Date | null;
  to?: Date | null;
  outcome?: IntegrityOutcome | null;
  /** Max rows to return for this page. Omit/null to return every matching row. */
  limit?: number | null;
  /** Rows to skip before the page (defaults to 0). */
  offset?: number | null;
}

export interface IntegrityHistoryList {
  total: number;
  entries: IntegrityHistoryEntry[];
}

/**
 * Full, searchable integrity-check history. Unlike the recent-window slice in
 * getBackupOverview, this returns EVERY matching row (newest first) so admins
 * can audit/export the complete compliance trail with date-range + outcome
 * filters. Outcome maps onto the (ran, integrityOk) tri-state:
 *   skipped      → ran = false
 *   passed       → ran = true  AND integrityOk = true
 *   failed       → ran = true  AND integrityOk = false
 *   inconclusive → ran = true  AND integrityOk IS NULL
 */
function buildIntegrityWhereConditions(query: IntegrityHistoryQuery) {
  const conditions = [];
  if (query.from) conditions.push(gte(integrityCheckRunsTable.createdAt, query.from));
  if (query.to) conditions.push(lte(integrityCheckRunsTable.createdAt, query.to));

  switch (query.outcome) {
    case "skipped":
      conditions.push(eq(integrityCheckRunsTable.ran, false));
      break;
    case "passed":
      conditions.push(
        eq(integrityCheckRunsTable.ran, true),
        eq(integrityCheckRunsTable.integrityOk, true),
      );
      break;
    case "failed":
      conditions.push(
        eq(integrityCheckRunsTable.ran, true),
        eq(integrityCheckRunsTable.integrityOk, false),
      );
      break;
    case "inconclusive":
      conditions.push(
        eq(integrityCheckRunsTable.ran, true),
        isNull(integrityCheckRunsTable.integrityOk),
      );
      break;
    default:
      break;
  }

  return conditions.length ? and(...conditions) : undefined;
}

export async function getIntegrityHistory(
  query: IntegrityHistoryQuery = {},
): Promise<IntegrityHistoryList> {
  const where = buildIntegrityWhereConditions(query);

  // Total matching count is independent of the requested page so the UI can
  // show "page X of Y" and decide whether more pages exist.
  const [{ value: total }] = await db
    .select({ value: count() })
    .from(integrityCheckRunsTable)
    .where(where);

  const baseQuery = db
    .select()
    .from(integrityCheckRunsTable)
    .where(where)
    .orderBy(desc(integrityCheckRunsTable.createdAt))
    .$dynamic();

  // A limit means "give me one page"; omitting it returns every matching row
  // (used by CSV export so it always covers the full filtered set).
  if (query.limit != null) {
    baseQuery.limit(query.limit).offset(query.offset ?? 0);
  }

  const rows = await baseQuery;
  const entries = rows.map(formatIntegrityHistory);
  return { total, entries };
}

// ── CSV helpers ───────────────────────────────────────────────────────────────

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function integrityRowToCsvLine(row: IntegrityCheckRun): string {
  const outcome = !row.ran
    ? "Skipped"
    : row.integrityOk === true
      ? "Passed"
      : row.integrityOk === false
        ? "Failed"
        : "Inconclusive";

  return [
    escapeCsvCell(new Date(row.createdAt).toISOString()),
    escapeCsvCell(row.triggeredBy),
    escapeCsvCell(outcome),
    escapeCsvCell(row.backupId != null ? `#${row.backupId}` : ""),
    escapeCsvCell(row.alerted ? "yes" : "no"),
    escapeCsvCell(row.message),
  ].join(",") + "\r\n";
}

/**
 * Async generator that yields the CSV header then rows in batches, never
 * buffering the full result set. Designed to be piped directly to an HTTP
 * response via Readable.from().
 */
export async function* streamIntegrityHistoryCsv(
  query: Omit<IntegrityHistoryQuery, "limit" | "offset"> = {},
): AsyncGenerator<string> {
  yield "When,Trigger,Outcome,Backup,Alerted,Detail\r\n";

  const BATCH = 500;
  const where = buildIntegrityWhereConditions(query);
  let offset = 0;

  while (true) {
    const rows = await db
      .select()
      .from(integrityCheckRunsTable)
      .where(where)
      .orderBy(desc(integrityCheckRunsTable.createdAt))
      .limit(BATCH)
      .offset(offset);

    for (const row of rows) {
      yield integrityRowToCsvLine(row);
    }

    if (rows.length < BATCH) break;
    offset += rows.length;
  }
}
