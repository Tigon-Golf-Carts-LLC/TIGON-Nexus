import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  jsonb,
  pgEnum,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const aiInsightScopeEnum = pgEnum("ai_insight_scope", [
  "portfolio",
  "site",
  // SERP per-keyword outranking recommendations. Distinct from "site" so its
  // ai_runs cache window never collides with regular site-insight generations.
  "serp_site",
]);

export const aiInsightCategoryEnum = pgEnum("ai_insight_category", [
  "working",
  "declining",
  "gap",
  "quick_win",
  "trend",
]);

export const aiInsightStatusEnum = pgEnum("ai_insight_status", [
  "new",
  "done",
  "dismissed",
  "snoozed",
]);

export const aiInsightPriorityEnum = pgEnum("ai_insight_priority", [
  "high",
  "medium",
  "low",
]);

// Snapshot of the strategy-context inputs available to the AI when a run was
// generated. Stored on ai_runs so the UI can show "Generated using N focus
// keywords, N declined plays, N completed tasks…" transparency for the run.
export type AiRunContextSummary = {
  focusKeywords: number;
  declinedPlays: number;
  completedSteps: number;
  hasStrategyNotes: boolean;
};

export type AiActionStep = {
  step: string;
  detail: string;
  expectedImpact: string;
  // Whether this step creates a brand-new asset/page or updates an existing one.
  // Always surfaced as a CREATE/UPDATE label in the UI.
  actionType?: "create" | "update";
};

export type AiInsightMetricSnapshot = {
  capturedAt: string;
  clicks7d: number;
  impressions7d: number;
  ctr7d: number;
  avgPosition7d: number;
};

export const aiRunsTable = pgTable("ai_runs", {
  id: serial("id").primaryKey(),
  scope: aiInsightScopeEnum("scope").notNull(),
  websiteId: integer("website_id").references(() => websitesTable.id, {
    onDelete: "set null",
  }),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  insightCount: integer("insight_count").notNull().default(0),
  triggeredBy: text("triggered_by").notNull().default("manual"),
  // What the AI knew when it generated this run (strategy-context counts).
  // Null for runs recorded before this column existed.
  contextSummary: jsonb("context_summary").$type<AiRunContextSummary | null>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const aiInsightsTable = pgTable("ai_insights", {
  id: serial("id").primaryKey(),
  scope: aiInsightScopeEnum("scope").notNull(),
  websiteId: integer("website_id").references(() => websitesTable.id, {
    onDelete: "cascade",
  }),
  category: aiInsightCategoryEnum("category").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  priority: aiInsightPriorityEnum("priority").notNull().default("medium"),
  expectedImpact: text("expected_impact"),
  actionPlan: jsonb("action_plan").$type<AiActionStep[]>().notNull().default([]),
  status: aiInsightStatusEnum("status").notNull().default("new"),
  snoozedUntil: timestamp("snoozed_until"),
  doneAt: timestamp("done_at"),
  reviewedBy: text("reviewed_by"),
  metricSnapshot: jsonb("metric_snapshot").$type<AiInsightMetricSnapshot | null>(),
  resultSnapshot: jsonb("result_snapshot").$type<AiInsightMetricSnapshot | null>(),
  runId: integer("run_id").references(() => aiRunsTable.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type AiDigestAction = {
  title: string;
  websiteId: number | null;
  domain: string | null;
  priority: string;
  expectedImpact: string;
};

export const aiDigestsTable = pgTable("ai_digests", {
  id: serial("id").primaryKey(),
  weekOf: timestamp("week_of").notNull(),
  summary: text("summary").notNull(),
  topActions: jsonb("top_actions").$type<AiDigestAction[]>().notNull().default([]),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAiInsightSchema = createInsertSchema(aiInsightsTable).omit({
  id: true,
  createdAt: true,
});
export const insertAiRunSchema = createInsertSchema(aiRunsTable).omit({
  id: true,
  createdAt: true,
});
export const insertAiDigestSchema = createInsertSchema(aiDigestsTable).omit({
  id: true,
  createdAt: true,
});

export type InsertAiInsight = z.infer<typeof insertAiInsightSchema>;
export type AiInsight = typeof aiInsightsTable.$inferSelect;
export type InsertAiRun = z.infer<typeof insertAiRunSchema>;
export type AiRun = typeof aiRunsTable.$inferSelect;
export type InsertAiDigest = z.infer<typeof insertAiDigestSchema>;
export type AiDigest = typeof aiDigestsTable.$inferSelect;
