import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  pgEnum,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const syncStatusEnum = pgEnum("sync_status", [
  "pending",
  "running",
  "completed",
  "failed",
]);

export const syncJobsTable = pgTable("sync_jobs", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  connectionId: integer("connection_id"),
  status: syncStatusEnum("status").notNull().default("pending"),
  progress: integer("progress"),
  propertiesSynced: integer("properties_synced"),
  newPropertiesFound: integer("new_properties_found"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
});

export const insertSyncJobSchema = createInsertSchema(syncJobsTable).omit({ id: true });
export type InsertSyncJob = z.infer<typeof insertSyncJobSchema>;
export type SyncJob = typeof syncJobsTable.$inferSelect;
