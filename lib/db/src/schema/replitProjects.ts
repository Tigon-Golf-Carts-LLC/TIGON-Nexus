import { pgTable, serial, text, timestamp, integer, jsonb, pgEnum } from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";

export const replitFixJobStatusEnum = pgEnum("replit_fix_job_status", [
  "pending",
  "running",
  "completed",
  "failed",
]);

export const replitProjectConnectionsTable = pgTable("replit_project_connections", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  replId: text("repl_id").notNull().unique(),
  replSlug: text("repl_slug"),
  apiTokenEncrypted: text("api_token_encrypted").notNull(),
  websiteId: integer("website_id").references(() => websitesTable.id, { onDelete: "set null" }),
  status: text("status").notNull().default("connected"),
  lastFixAt: timestamp("last_fix_at"),
  lastDeployAt: timestamp("last_deploy_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const replitFixJobsTable = pgTable("replit_fix_jobs", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => replitProjectConnectionsTable.id, { onDelete: "cascade" }),
  status: replitFixJobStatusEnum("status").notNull().default("pending"),
  summary: text("summary"),
  fixesApplied: jsonb("fixes_applied"),
  error: text("error"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type ReplitProjectConnection = typeof replitProjectConnectionsTable.$inferSelect;
export type ReplitFixJob = typeof replitFixJobsTable.$inferSelect;
