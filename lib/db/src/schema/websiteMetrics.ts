import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  date,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const websiteDailyMetricsTable = pgTable("website_daily_metrics", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  source: text("source").notNull().default("gsc"),
  clicks: integer("clicks").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  ctr: numeric("ctr", { precision: 6, scale: 4 }).notNull().default("0"),
  avgPosition: numeric("avg_position", { precision: 6, scale: 2 }).notNull().default("0"),
  sessions: integer("sessions"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const websiteTopQueriesTable = pgTable("website_top_queries", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  syncedAt: timestamp("synced_at").notNull().defaultNow(),
  query: text("query").notNull(),
  page: text("page"),
  clicks: integer("clicks").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  ctr: numeric("ctr", { precision: 6, scale: 4 }).notNull().default("0"),
  position: numeric("position", { precision: 6, scale: 2 }).notNull().default("0"),
  trend: text("trend").notNull().default("stable"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertDailyMetricSchema = createInsertSchema(websiteDailyMetricsTable).omit({ id: true, createdAt: true });
export type InsertDailyMetric = z.infer<typeof insertDailyMetricSchema>;
export type DailyMetric = typeof websiteDailyMetricsTable.$inferSelect;

export const insertTopQuerySchema = createInsertSchema(websiteTopQueriesTable).omit({ id: true, createdAt: true });
export type InsertTopQuery = z.infer<typeof insertTopQuerySchema>;
export type TopQuery = typeof websiteTopQueriesTable.$inferSelect;
