import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  pgEnum,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { socialPostsTable } from "./socialPosts";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const targetStatusEnum = pgEnum("post_target_status", [
  "pending",
  "published",
  "failed",
]);

export const socialPostTargetsTable = pgTable(
  "social_post_targets",
  {
    id: serial("id").primaryKey(),
    postId: integer("post_id")
      .notNull()
      .references(() => socialPostsTable.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    // Per-platform content override; null means fall back to the post body.
    content: text("content"),
    status: targetStatusEnum("status").notNull().default("pending"),
    publishedAt: timestamp("published_at"),
    externalUrl: text("external_url"),
    // UTM-tagged destination link for this platform (computed at schedule time).
    taggedUrl: text("tagged_url"),
    // Seeded post-publish analytics.
    likes: integer("likes").notNull().default(0),
    reach: integer("reach").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("post_platform_unique").on(t.postId, t.platform)],
);

export const insertSocialPostTargetSchema = createInsertSchema(
  socialPostTargetsTable,
).omit({ id: true, createdAt: true });
export type InsertSocialPostTarget = z.infer<typeof insertSocialPostTargetSchema>;
export type SocialPostTarget = typeof socialPostTargetsTable.$inferSelect;
