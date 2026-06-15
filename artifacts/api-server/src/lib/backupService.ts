import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
import { db, backupRunsTable, type BackupRun } from "@workspace/db";
import { desc, eq, inArray } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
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

    const now = new Date();
    const [updated] = await db
      .update(backupRunsTable)
      .set({
        status: "completed",
        sizeBytes: stat.size,
        tableCount,
        verified: true,
        verifiedAt: now,
        completedAt: now,
      })
      .where(eq(backupRunsTable.id, id))
      .returning();

    await pruneOldBackups();

    await writeAuditLog({
      actorUserId: args.actorUserId ?? null,
      actorEmail: args.actorEmail ?? null,
      action: "backup.completed",
      entityType: "backup",
      entityId: id,
      summary: `Database backup completed (${tableCount} tables, ${stat.size} bytes, ${args.trigger})`,
      metadata: { fileName, trigger: args.trigger },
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
    throw new BackupError("Backup file is no longer on disk", 410);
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
    const durationMs = Date.now() - started;

    await writeAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: actor.email ?? null,
      action: "backup.restore_check",
      entityType: "backup",
      entityId: id,
      summary: ok
        ? `Restore smoke test passed (${rows.length} tables matched)`
        : `Restore smoke test found ${mismatchCount} row-count mismatch(es)`,
      metadata: { tables: rows.length, mismatchCount },
    });

    return {
      id,
      ok,
      scratchDb,
      durationMs,
      tables: rows,
      mismatchCount,
      message: ok
        ? `Restored ${rows.length} tables into a scratch database; all row counts matched live.`
        : `Restored into a scratch database, but ${mismatchCount} table(s) had row-count differences (expected if live data changed since the backup).`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, id, scratchDb }, "Restore smoke test failed");
    await writeAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: actor.email ?? null,
      action: "backup.restore_check",
      entityType: "backup",
      entityId: id,
      summary: `Restore smoke test could not complete: ${message}`,
      metadata: { error: message },
    });
    return {
      id,
      ok: false,
      scratchDb,
      durationMs: Date.now() - started,
      tables: [],
      mismatchCount: 0,
      message: `Restore smoke test could not complete in this environment: ${message}`,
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

export interface BackupOverview {
  schedule: string;
  backupDir: string;
  lastBackupAt: string | null;
  lastVerifiedAt: string | null;
  totalBackups: number;
  totalSizeBytes: number;
  runs: BackupRun[];
}

export async function getBackupOverview(limit = 30): Promise<BackupOverview> {
  const runs = await db
    .select()
    .from(backupRunsTable)
    .orderBy(desc(backupRunsTable.startedAt))
    .limit(limit);

  const completed = runs.filter((r) => r.status === "completed");
  const lastCompleted = completed[0] ?? null;

  return {
    schedule: BACKUP_SCHEDULE,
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
  };
}
