import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  pgEnum,
  jsonb,
  boolean,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const postStatusEnum = pgEnum("post_status", [
  "draft",
  "approved",
  "scheduled",
  "published",
  "failed",
]);

export const socialPostsTable = pgTable("social_posts", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: postStatusEnum("status").notNull().default("draft"),
  // Optional brand/website association.
  websiteId: integer("website_id").references(() => websitesTable.id, {
    onDelete: "set null",
  }),
  authorUserId: integer("author_user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  // Selected media URLs from the media library.
  mediaUrls: jsonb("media_urls").$type<string[]>().notNull().default([]),
  // UTM attribution (Phase 8.5): per-post toggle + campaign override + the
  // destination link that gets UTM-tagged when the post is scheduled.
  utmEnabled: boolean("utm_enabled").notNull().default(true),
  utmCampaign: text("utm_campaign"),
  landingUrl: text("landing_url"),
  scheduledFor: timestamp("scheduled_for"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertSocialPostSchema = createInsertSchema(socialPostsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSocialPost = z.infer<typeof insertSocialPostSchema>;
export type SocialPost = typeof socialPostsTable.$inferSelect;
