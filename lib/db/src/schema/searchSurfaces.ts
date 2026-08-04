import {
  pgTable,
  serial,
  timestamp,
  integer,
  numeric,
  pgEnum,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const searchSurfaceEnum = pgEnum("search_surface", [
  "web",
  "image",
  "ai_overview",
  "shopping",
  "video",
]);

export const websiteSearchSurfacesTable = pgTable(
  "website_search_surfaces",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    surface: searchSurfaceEnum("surface").notNull(),
    clicks7d: integer("clicks_7d").notNull().default(0),
    impressions7d: integer("impressions_7d").notNull().default(0),
    ctr: numeric("ctr", { precision: 6, scale: 4 }).notNull().default("0"),
    avgPosition: numeric("avg_position", { precision: 6, scale: 2 }).notNull().default("0"),
    clicksChange: numeric("clicks_change", { precision: 8, scale: 4 }).notNull().default("0"),
    // For ai_overview: percentage of tracked queries where we appear in the AI Overview.
    presencePct: numeric("presence_pct", { precision: 5, scale: 2 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("website_surface_unique").on(t.websiteId, t.surface)],
);

export const insertSearchSurfaceSchema = createInsertSchema(websiteSearchSurfacesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertSearchSurface = z.infer<typeof insertSearchSurfaceSchema>;
export type SearchSurface = typeof websiteSearchSurfacesTable.$inferSelect;
