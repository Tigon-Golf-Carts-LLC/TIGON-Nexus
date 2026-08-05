import { pgTable, serial, text, timestamp, integer } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// ── Global competitor directory ──────────────────────────────────────────────
// Portfolio-wide list of competitor businesses (not tied to a single website,
// unlike website_competitors used by share-of-voice tracking).
export const globalCompetitorsTable = pgTable("global_competitors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  location: text("location"), // city / area, freeform
  state: text("state"), // e.g. "NJ" — the main grouping/sorting axis
  createdByUserId: integer("created_by_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertGlobalCompetitorSchema = createInsertSchema(globalCompetitorsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertGlobalCompetitor = z.infer<typeof insertGlobalCompetitorSchema>;
export type GlobalCompetitor = typeof globalCompetitorsTable.$inferSelect;
