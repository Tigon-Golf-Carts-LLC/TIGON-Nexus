import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  bigint,
  boolean,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const backupStatusEnum = pgEnum("backup_status", [
  "running",
  "completed",
  "failed",
]);

/**
 * Record of an automated/manual database backup run. Each row corresponds to a
 * real pg_dump artifact written to the local backups directory. A backup is
 * considered "verified" once pg_restore can read the archive table-of-contents.
 */
export const backupRunsTable = pgTable(
  "backup_runs",
  {
    id: serial("id").primaryKey(),
    status: backupStatusEnum("status").notNull().default("running"),
    // How the run was started: "schedule" | "manual" | "seed".
    trigger: text("trigger").notNull().default("schedule"),
    fileName: text("file_name"),
    filePath: text("file_path"),
    // Durable copy in object storage (`/<bucket>/<object>`); null when the
    // dump only exists on the local (ephemeral) disk.
    storagePath: text("storage_path"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    tableCount: integer("table_count"),
    verified: boolean("verified").notNull().default(false),
    verifiedAt: timestamp("verified_at"),
    // Last restore-integrity (scratch-DB smoke test) result for this backup.
    // integrityOk is tri-state: true=passed, false=failed, null=never run or
    // inconclusive (e.g. CREATE DATABASE not permitted in this environment).
    integrityCheckedAt: timestamp("integrity_checked_at"),
    integrityOk: boolean("integrity_ok"),
    integrityMessage: text("integrity_message"),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    completedAt: timestamp("completed_at"),
    createdByEmail: text("created_by_email"),
  },
  (t) => [index("backup_runs_started_at_idx").on(t.startedAt)],
);

export const insertBackupRunSchema = createInsertSchema(backupRunsTable).omit({
  id: true,
});
export type InsertBackupRun = z.infer<typeof insertBackupRunSchema>;
export type BackupRun = typeof backupRunsTable.$inferSelect;

/**
 * History of scheduled/manual restore-integrity checks. Each row is one
 * invocation of the integrity check (the latest verdict is still mirrored onto
 * backup_runs for the per-file column, but this table keeps the full trail so
 * admins can see how checks have trended over time). integrityOk is tri-state:
 * true=passed, false=failed, null=inconclusive (or no backup was available).
 */
export const integrityCheckRunsTable = pgTable(
  "integrity_check_runs",
  {
    id: serial("id").primaryKey(),
    // The backup that was checked, if any (null when no backup existed). Set to
    // null rather than cascade-deleted so history survives backup pruning.
    backupId: integer("backup_id").references(() => backupRunsTable.id, {
      onDelete: "set null",
    }),
    // Whether the check actually ran (false when there was no backup to check).
    ran: boolean("ran").notNull().default(false),
    integrityOk: boolean("integrity_ok"),
    alerted: boolean("alerted").notNull().default(false),
    // "schedule" | "manual".
    triggeredBy: text("triggered_by").notNull().default("schedule"),
    message: text("message").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("integrity_check_runs_created_at_idx").on(t.createdAt)],
);

export const insertIntegrityCheckRunSchema = createInsertSchema(
  integrityCheckRunsTable,
).omit({ id: true });
export type InsertIntegrityCheckRun = z.infer<typeof insertIntegrityCheckRunSchema>;
export type IntegrityCheckRun = typeof integrityCheckRunsTable.$inferSelect;
