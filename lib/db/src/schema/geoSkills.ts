import { pgTable, serial, text, integer, timestamp, jsonb, boolean } from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";

export type SkillAssignment = { program: string; section: string };
export const nexusSkillsTable = pgTable("nexus_skills", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  filename: text("filename").notNull(),
  kind: text("kind").notNull(),
  storagePath: text("storage_path"),
  bundledKey: text("bundled_key").unique(),
  assignments: jsonb("assignments").$type<SkillAssignment[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  deleted: boolean("deleted").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const geoRunsTable = pgTable("geo_runs", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id").references(() => websitesTable.id, { onDelete: "cascade" }),
  targetUrl: text("target_url"),
  mode: text("mode").notNull(),
  provider: text("provider").notNull(),
  status: text("status").notNull(),
  report: text("report"),
  error: text("error"),
  evidence: jsonb("evidence"),
  skillIds: jsonb("skill_ids").$type<number[]>().notNull().default([]),
  execution: jsonb("execution"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});
