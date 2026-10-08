import { pgTable, uuid, integer, text, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { websitesTable } from "./websites";

export const salesRunsTable = pgTable("sales_runs", {
  id: uuid("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  websiteId: integer("website_id").references(() => websitesTable.id, { onDelete: "set null" }),
  mode: text("mode").notNull(),
  provider: text("provider").notNull(),
  target: text("target").notNull(),
  context: text("context").notNull(),
  url: text("url"),
  status: text("status").notNull().default("running"),
  progress: text("progress").notNull().default("Starting"),
  report: text("report"),
  error: text("error"),
  evidence: jsonb("evidence").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("sales_runs_user_created_idx").on(t.userId, t.createdAt)]);
