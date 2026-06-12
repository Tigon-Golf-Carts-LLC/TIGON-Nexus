import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  pgEnum,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const breakdownDimensionEnum = pgEnum("breakdown_dimension", [
  "traffic_source",
  "top_page",
  "country",
  "device",
]);

export const websiteBreakdownsTable = pgTable("website_breakdowns", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  dimension: breakdownDimensionEnum("dimension").notNull(),
  label: text("label").notNull(),
  clicks: integer("clicks").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  ctr: numeric("ctr", { precision: 6, scale: 4 }),
  position: numeric("position", { precision: 6, scale: 2 }),
  sessions: integer("sessions"),
  percentage: numeric("percentage", { precision: 5, scale: 2 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertBreakdownSchema = createInsertSchema(websiteBreakdownsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertBreakdown = z.infer<typeof insertBreakdownSchema>;
export type Breakdown = typeof websiteBreakdownsTable.$inferSelect;
