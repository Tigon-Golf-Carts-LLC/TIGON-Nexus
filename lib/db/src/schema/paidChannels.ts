import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  boolean,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Seeded/deterministic Paid Channels & Call Tracking (Phase 8.6).
 *
 * Holds paid-advertising accounts (Google Ads / Microsoft Ads), their campaigns
 * mapped to a website, daily campaign performance over time, per-keyword paid
 * footprint (used to flag wasted spend on terms already #1 organically), and
 * call-tracking conversions (CallRail-style) alongside web conversions.
 *
 * No live ad APIs — generators live in paidChannelsService.ts and are mirrored
 * byte-for-byte in scripts/src/seedPhase86.ts.
 */

export const adPlatformEnum = pgEnum("ad_platform", [
  "google_ads",
  "microsoft_ads",
]);

export const adAccountsTable = pgTable("ad_accounts", {
  id: serial("id").primaryKey(),
  platform: adPlatformEnum("platform").notNull(),
  accountName: text("account_name").notNull(),
  externalId: text("external_id").notNull().unique(),
  currency: text("currency").notNull().default("USD"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const adCampaignsTable = pgTable(
  "ad_campaigns",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => adAccountsTable.id, { onDelete: "cascade" }),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    status: text("status").notNull().default("enabled"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ad_campaigns_account_idx").on(t.accountId),
    index("ad_campaigns_website_idx").on(t.websiteId),
  ],
);

export const adCampaignDailyTable = pgTable(
  "ad_campaign_daily",
  {
    id: serial("id").primaryKey(),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => adCampaignsTable.id, { onDelete: "cascade" }),
    date: timestamp("date").notNull(),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    cost: numeric("cost", { precision: 12, scale: 2 }).notNull().default("0"),
    conversions: integer("conversions").notNull().default(0),
    conversionValue: numeric("conversion_value", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
  },
  (t) => [
    uniqueIndex("ad_campaign_daily_campaign_date_idx").on(t.campaignId, t.date),
    index("ad_campaign_daily_date_idx").on(t.date),
  ],
);

export const adKeywordsTable = pgTable(
  "ad_keywords",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    matchType: text("match_type").notNull().default("phrase"),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    cost: numeric("cost", { precision: 12, scale: 2 }).notNull().default("0"),
    conversions: integer("conversions").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ad_keywords_website_keyword_idx").on(t.websiteId, t.keyword),
    index("ad_keywords_website_idx").on(t.websiteId),
  ],
);

export const callConversionsTable = pgTable(
  "call_conversions",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    // Attribution source for the call (e.g. google_ads, paid_search, organic,
    // direct, referral). Mirrors CallRail source tracking.
    source: text("source").notNull(),
    callerMasked: text("caller_masked").notNull(),
    durationSec: integer("duration_sec").notNull().default(0),
    firstTime: boolean("first_time").notNull().default(false),
    value: numeric("value", { precision: 10, scale: 2 }),
    recordingUrl: text("recording_url"),
    occurredAt: timestamp("occurred_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("call_conversions_website_idx").on(t.websiteId),
    index("call_conversions_occurred_idx").on(t.occurredAt),
  ],
);

export const insertAdAccountSchema = createInsertSchema(adAccountsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertAdAccount = z.infer<typeof insertAdAccountSchema>;
export type AdAccount = typeof adAccountsTable.$inferSelect;

export const insertAdCampaignSchema = createInsertSchema(adCampaignsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertAdCampaign = z.infer<typeof insertAdCampaignSchema>;
export type AdCampaign = typeof adCampaignsTable.$inferSelect;

export const insertAdCampaignDailySchema = createInsertSchema(
  adCampaignDailyTable,
).omit({ id: true });
export type InsertAdCampaignDaily = z.infer<typeof insertAdCampaignDailySchema>;
export type AdCampaignDaily = typeof adCampaignDailyTable.$inferSelect;

export const insertAdKeywordSchema = createInsertSchema(adKeywordsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertAdKeyword = z.infer<typeof insertAdKeywordSchema>;
export type AdKeyword = typeof adKeywordsTable.$inferSelect;

export const insertCallConversionSchema = createInsertSchema(
  callConversionsTable,
).omit({ id: true, createdAt: true });
export type InsertCallConversion = z.infer<typeof insertCallConversionSchema>;
export type CallConversion = typeof callConversionsTable.$inferSelect;
