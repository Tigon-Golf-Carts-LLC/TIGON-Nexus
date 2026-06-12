import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Seeded/deterministic Reviews & Local Reputation (Phase 8.8).
 *
 * Holds Google Business Profile (GBP) locations mapped to a website, daily
 * local-search performance per location, customer reviews, and AI-drafted
 * responses that require explicit human approval before a (simulated) post.
 *
 * No live GBP API — generators live in reviewsService.ts and are mirrored
 * byte-for-byte in scripts/src/seedPhase88.ts. The "post response" action is
 * simulated; the human-approval gate is still enforced server-side.
 */

export const reviewResponseStatusEnum = pgEnum("review_response_status", [
  "none",
  "draft",
  "approved",
  "posted",
]);

export const gbpLocationsTable = pgTable(
  "gbp_locations",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "cascade",
    }),
    locationName: text("location_name").notNull(),
    addressLine: text("address_line").notNull(),
    city: text("city").notNull(),
    state: text("state").notNull(),
    phone: text("phone").notNull(),
    placeId: text("place_id").notNull().unique(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("gbp_locations_website_idx").on(t.websiteId)],
);

export const gbpLocationDailyTable = pgTable(
  "gbp_location_daily",
  {
    id: serial("id").primaryKey(),
    locationId: integer("location_id")
      .notNull()
      .references(() => gbpLocationsTable.id, { onDelete: "cascade" }),
    date: timestamp("date").notNull(),
    searchViews: integer("search_views").notNull().default(0),
    mapViews: integer("map_views").notNull().default(0),
    directionRequests: integer("direction_requests").notNull().default(0),
    calls: integer("calls").notNull().default(0),
  },
  (t) => [
    uniqueIndex("gbp_location_daily_location_date_idx").on(t.locationId, t.date),
    index("gbp_location_daily_date_idx").on(t.date),
  ],
);

export const gbpReviewsTable = pgTable(
  "gbp_reviews",
  {
    id: serial("id").primaryKey(),
    locationId: integer("location_id")
      .notNull()
      .references(() => gbpLocationsTable.id, { onDelete: "cascade" }),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "set null",
    }),
    externalId: text("external_id").notNull().unique(),
    authorName: text("author_name").notNull(),
    rating: integer("rating").notNull(),
    text: text("text").notNull(),
    responseStatus: reviewResponseStatusEnum("response_status")
      .notNull()
      .default("none"),
    reviewedAt: timestamp("reviewed_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("gbp_reviews_location_idx").on(t.locationId),
    index("gbp_reviews_reviewed_idx").on(t.reviewedAt),
  ],
);

export const gbpReviewResponsesTable = pgTable("gbp_review_responses", {
  id: serial("id").primaryKey(),
  reviewId: integer("review_id")
    .notNull()
    .references(() => gbpReviewsTable.id, { onDelete: "cascade" })
    .unique(),
  draftText: text("draft_text").notNull(),
  status: text("status").notNull().default("draft"),
  generatedByAi: boolean("generated_by_ai").notNull().default(true),
  approvedByEmail: text("approved_by_email"),
  approvedAt: timestamp("approved_at"),
  postedAt: timestamp("posted_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertGbpLocationSchema = createInsertSchema(gbpLocationsTable).omit(
  { id: true, createdAt: true },
);
export type InsertGbpLocation = z.infer<typeof insertGbpLocationSchema>;
export type GbpLocation = typeof gbpLocationsTable.$inferSelect;

export const insertGbpLocationDailySchema = createInsertSchema(
  gbpLocationDailyTable,
).omit({ id: true });
export type InsertGbpLocationDaily = z.infer<typeof insertGbpLocationDailySchema>;
export type GbpLocationDaily = typeof gbpLocationDailyTable.$inferSelect;

export const insertGbpReviewSchema = createInsertSchema(gbpReviewsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertGbpReview = z.infer<typeof insertGbpReviewSchema>;
export type GbpReview = typeof gbpReviewsTable.$inferSelect;

export const insertGbpReviewResponseSchema = createInsertSchema(
  gbpReviewResponsesTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertGbpReviewResponse = z.infer<
  typeof insertGbpReviewResponseSchema
>;
export type GbpReviewResponse = typeof gbpReviewResponsesTable.$inferSelect;
