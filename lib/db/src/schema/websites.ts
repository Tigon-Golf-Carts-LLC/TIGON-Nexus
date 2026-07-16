import {
  pgTable,
  serial,
  text,
  timestamp,
  boolean,
  integer,
  numeric,
  pgEnum,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const websiteDataStatusEnum = pgEnum("website_data_status", [
  "synced",
  "syncing",
  "error",
  "pending",
  "new",
]);

export const websitesTable = pgTable("websites", {
  id: serial("id").primaryKey(),
  domain: text("domain").notNull().unique(),
  displayName: text("display_name"),
  starred: boolean("starred").notNull().default(false),
  healthScore: integer("health_score").notNull().default(50),
  dataStatus: websiteDataStatusEnum("data_status").notNull().default("pending"),
  gscPropertyUrl: text("gsc_property_url"),
  ga4PropertyId: text("ga4_property_id"),
  cloudflareZoneId: text("cloudflare_zone_id"),
  bingSiteUrl: text("bing_site_url"),
  yandexHostId: text("yandex_host_id"),
  tags: text("tags").array(),
  clicks7d: integer("clicks_7d").notNull().default(0),
  impressions7d: integer("impressions_7d").notNull().default(0),
  ctr7d: numeric("ctr_7d", { precision: 6, scale: 4 }).notNull().default("0"),
  avgPosition7d: numeric("avg_position_7d", { precision: 6, scale: 2 }).notNull().default("0"),
  sessions7d: integer("sessions_7d"),
  clicksChange: numeric("clicks_change", { precision: 8, scale: 4 }).notNull().default("0"),
  impressionsChange: numeric("impressions_change", { precision: 8, scale: 4 }).notNull().default("0"),
  sessionsChange: numeric("sessions_change", { precision: 8, scale: 4 }),
  bingClicks7d: integer("bing_clicks_7d"),
  bingImpressions7d: integer("bing_impressions_7d"),
  yandexClicks7d: integer("yandex_clicks_7d"),
  yandexImpressions7d: integer("yandex_impressions_7d"),
  cfRequests7d: integer("cf_requests_7d"),
  cfThreatsBlocked7d: integer("cf_threats_blocked_7d"),
  cfCachePercent: numeric("cf_cache_percent", { precision: 5, scale: 2 }),
  cfBotPercent: numeric("cf_bot_percent", { precision: 5, scale: 2 }),
  youtubeChannelId: text("youtube_channel_id"),
  ytSubscribers: integer("yt_subscribers"),
  ytViews28d: integer("yt_views_28d"),
  ytWatchHours28d: numeric("yt_watch_hours_28d", { precision: 12, scale: 1 }),
  ytVideos: integer("yt_videos"),
  merchantCenterId: text("merchant_center_id"),
  mcProductsActive: integer("mc_products_active"),
  mcProductsDisapproved: integer("mc_products_disapproved"),
  mcProductsPending: integer("mc_products_pending"),
  mcShoppingClicks7d: integer("mc_shopping_clicks_7d"),
  mcShoppingImpressions7d: integer("mc_shopping_impressions_7d"),
  // Optional Twilio phone number for call analytics, E.164 format (e.g. +12155551234). One number per asset.
  twilioPhoneNumber: text("twilio_phone_number"),
  // Per-asset strategy notes and instructions set by the team.
  strategyNotes: text("strategy_notes"),
  instructions: text("instructions"),
  lastSynced: timestamp("last_synced"),
  // Per-site AI Search Visibility sub-score (0-100), recomputed by AI-visibility checks.
  aiVisibilityScore: integer("ai_visibility_score"),
  aiVisibilityScoredAt: timestamp("ai_visibility_scored_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertWebsiteSchema = createInsertSchema(websitesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertWebsite = z.infer<typeof insertWebsiteSchema>;
export type Website = typeof websitesTable.$inferSelect;
