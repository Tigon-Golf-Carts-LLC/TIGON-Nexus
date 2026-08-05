import { pgTable, serial, text, timestamp, integer, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// ── Global competitor directory ──────────────────────────────────────────────
// Portfolio-wide list of competitor businesses (not tied to a single website,
// unlike website_competitors used by share-of-voice tracking).
export const globalCompetitorsTable = pgTable(
  "global_competitors",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    // Normalized hostname (lowercase, no scheme/www/path) — the dedupe key.
    // Enforced unique at the DB level so two concurrent imports (or an import
    // racing a manual add) can't both insert the same business.
    hostname: text("hostname").notNull(),
    location: text("location"), // city / area, freeform
    state: text("state"), // e.g. "NJ" — the main grouping/sorting axis
    createdByUserId: integer("created_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("global_competitors_hostname_idx").on(t.hostname)],
);

export const insertGlobalCompetitorSchema = createInsertSchema(globalCompetitorsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertGlobalCompetitor = z.infer<typeof insertGlobalCompetitorSchema>;
export type GlobalCompetitor = typeof globalCompetitorsTable.$inferSelect;
