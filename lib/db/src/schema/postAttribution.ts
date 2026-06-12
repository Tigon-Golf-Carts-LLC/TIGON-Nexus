import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  index,
} from "drizzle-orm/pg-core";
import { socialPostsTable } from "./socialPosts";
import { socialPostTargetsTable } from "./socialPostTargets";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Seeded/deterministic UTM attribution (Phase 8.5). One row per
 * published post-target per day, holding the GA4 sessions/conversions/revenue
 * attributed to that post via its UTM parameters. Joined back to posts by
 * postId/targetId; platform + campaign are denormalized for fast reporting.
 *
 * No real GA4 ingestion — generators live in attributionService.ts and are
 * mirrored byte-for-byte in scripts/src/seedPhase85.ts.
 */
export const postAttributionTable = pgTable(
  "post_attribution",
  {
    id: serial("id").primaryKey(),
    postId: integer("post_id")
      .notNull()
      .references(() => socialPostsTable.id, { onDelete: "cascade" }),
    targetId: integer("target_id")
      .notNull()
      .references(() => socialPostTargetsTable.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    campaign: text("campaign").notNull(),
    date: timestamp("date").notNull(),
    sessions: integer("sessions").notNull().default(0),
    conversions: integer("conversions").notNull().default(0),
    revenue: numeric("revenue", { precision: 12, scale: 2 }).notNull().default("0"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("post_attribution_post_idx").on(t.postId),
    index("post_attribution_date_idx").on(t.date),
  ],
);

export const insertPostAttributionSchema = createInsertSchema(
  postAttributionTable,
).omit({ id: true, createdAt: true });
export type InsertPostAttribution = z.infer<typeof insertPostAttributionSchema>;
export type PostAttribution = typeof postAttributionTable.$inferSelect;
