import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  date,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { findingSeverityEnum } from "./technicalSeo";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// ── Enums ────────────────────────────────────────────────────────────────────
// AI assistant crawlers we track. "other" buckets long-tail/unknown AI agents.
export const aiBotEnum = pgEnum("ai_bot", [
  "gptbot",
  "claudebot",
  "perplexitybot",
  "google_extended",
  "bingbot_copilot",
  "amazonbot",
  "bytespider",
  "other",
]);

export const aiAuditFileEnum = pgEnum("ai_audit_file", ["robots_txt", "llms_txt"]);

export const aiAuditStatusEnum = pgEnum("ai_audit_status", [
  "ok",
  "warning",
  "blocked",
  "missing",
]);

// ── Per-site / per-bot AI crawler activity over time ─────────────────────────
export const aiCrawlerActivityTable = pgTable(
  "ai_crawler_activity",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    sampleDate: date("sample_date").notNull(),
    bot: aiBotEnum("bot").notNull(),
    requests: integer("requests").notNull().default(0),
    pagesCrawled: integer("pages_crawled").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ai_crawler_activity_unique").on(t.websiteId, t.bot, t.sampleDate),
    index("ai_crawler_activity_site_date_idx").on(t.websiteId, t.sampleDate),
  ],
);

export const insertAiCrawlerActivitySchema = createInsertSchema(
  aiCrawlerActivityTable,
).omit({ id: true, createdAt: true });
export type InsertAiCrawlerActivity = z.infer<typeof insertAiCrawlerActivitySchema>;
export type AiCrawlerActivity = typeof aiCrawlerActivityTable.$inferSelect;

// ── robots.txt / llms.txt audit findings (current snapshot per site) ─────────
export const aiRobotsAuditTable = pgTable(
  "ai_robots_audit",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    auditDate: date("audit_date").notNull(),
    fileType: aiAuditFileEnum("file_type").notNull(),
    // The AI bot the rule concerns; null = a general (all-agents) rule.
    bot: aiBotEnum("bot"),
    status: aiAuditStatusEnum("status").notNull(),
    severity: findingSeverityEnum("severity").notNull(),
    detail: text("detail").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_robots_audit_site_date_idx").on(t.websiteId, t.auditDate)],
);

export const insertAiRobotsAuditSchema = createInsertSchema(
  aiRobotsAuditTable,
).omit({ id: true, createdAt: true });
export type InsertAiRobotsAudit = z.infer<typeof insertAiRobotsAuditSchema>;
export type AiRobotsAudit = typeof aiRobotsAuditTable.$inferSelect;
