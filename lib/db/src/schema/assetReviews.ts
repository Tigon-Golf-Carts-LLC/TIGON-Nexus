import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Manual "Reviewed & Fixed" check-offs for digital assets (domains) flagged in
 * the Underperforming Assets panel. One CURRENT review per website: checking the
 * box upserts a row (capturing WHO + WHEN); unchecking deletes it. This is a
 * human acknowledgement log — entirely separate from the seeded GBP `reviews`
 * (gbp_*) tables.
 */
export const assetReviewsTable = pgTable(
  "asset_reviews",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at").notNull().defaultNow(),
  },
  (t) => ({
    websiteUnique: uniqueIndex("asset_reviews_website_unique").on(t.websiteId),
  }),
);

export const insertAssetReviewSchema = createInsertSchema(assetReviewsTable).omit({
  id: true,
  reviewedAt: true,
});

export type InsertAssetReview = z.infer<typeof insertAssetReviewSchema>;
export type AssetReview = typeof assetReviewsTable.$inferSelect;
