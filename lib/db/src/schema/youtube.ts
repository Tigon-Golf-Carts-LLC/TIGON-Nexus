import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const youtubeVideosTable = pgTable("youtube_videos", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  videoId: text("video_id"),
  title: text("title").notNull(),
  views: integer("views").notNull().default(0),
  watchHours: numeric("watch_hours", { precision: 10, scale: 1 }).notNull().default("0"),
  likes: integer("likes").notNull().default(0),
  comments: integer("comments").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  ctr: numeric("ctr", { precision: 6, scale: 4 }).notNull().default("0"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertYoutubeVideoSchema = createInsertSchema(youtubeVideosTable).omit({
  id: true,
  createdAt: true,
});
export type InsertYoutubeVideo = z.infer<typeof insertYoutubeVideoSchema>;
export type YoutubeVideo = typeof youtubeVideosTable.$inferSelect;
