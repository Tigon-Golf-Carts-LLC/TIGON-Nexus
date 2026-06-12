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
