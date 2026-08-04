import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  date,
  pgEnum,
  unique,
  uniqueIndex,
  index,
  numeric,
  jsonb,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { usersTable } from "./users";
import { aiRunsTable, aiInsightPriorityEnum, type AiActionStep } from "./aiInsights";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const serpTrackingFrequencyEnum = pgEnum("serp_tracking_frequency", [
  "daily",
  "weekly",
  "monthly",
]);

export const keywordSourceEnum = pgEnum("keyword_source", ["manual", "promoted"]);

export const serpFeatureEnum = pgEnum("serp_feature", [
  "ai_overview",
  "featured_snippet",
  "image_pack",
  "shopping",
  "local_pack",
]);

// ── Per-site priority keywords ───────────────────────────────────────────────
export const websitePriorityKeywordsTable = pgTable(
  "website_priority_keywords",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    source: keywordSourceEnum("source").notNull().default("manual"),
    createdByUserId: integer("created_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("website_keyword_unique").on(t.websiteId, t.keyword)],
);

export const insertPriorityKeywordSchema = createInsertSchema(
  websitePriorityKeywordsTable,
).omit({ id: true, createdAt: true });
export type InsertPriorityKeyword = z.infer<typeof insertPriorityKeywordSchema>;
export type PriorityKeyword = typeof websitePriorityKeywordsTable.$inferSelect;

// ── Per-site named competitors ───────────────────────────────────────────────
export const websiteCompetitorsTable = pgTable(
  "website_competitors",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    label: text("label"),
    createdByUserId: integer("created_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("website_competitor_unique").on(t.websiteId, t.domain)],
);

export const insertCompetitorSchema = createInsertSchema(
  websiteCompetitorsTable,
).omit({ id: true, createdAt: true });
export type InsertCompetitor = z.infer<typeof insertCompetitorSchema>;
export type Competitor = typeof websiteCompetitorsTable.$inferSelect;

// ── Per-site SERP tracking config (1:1 with website) ─────────────────────────
export const websiteSerpConfigTable = pgTable("website_serp_config", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .unique()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  frequency: serpTrackingFrequencyEnum("frequency").notNull().default("weekly"),
  enabled: boolean("enabled").notNull().default(false),
  lastTrackedAt: timestamp("last_tracked_at"),
  // Optional sitemap.xml URL crawled to build the page inventory that grounds
  // AI outranking recommendations in the site's actual pages.
  sitemapUrl: text("sitemap_url"),
  pagesCrawledAt: timestamp("pages_crawled_at"),
  updatedByUserId: integer("updated_by_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertSerpConfigSchema = createInsertSchema(
  websiteSerpConfigTable,
).omit({ id: true, updatedAt: true });
export type InsertSerpConfig = z.infer<typeof insertSerpConfigSchema>;
export type SerpConfig = typeof websiteSerpConfigTable.$inferSelect;

// ── Website sitemaps (multiple sitemap URLs per asset) ────────────────────────
// Each row is one sitemap.xml URL added by the team. Pages crawled from a
// sitemap are linked back via websitePagesTable.sitemapId so that deleting a
// sitemap automatically purges its pages (ON DELETE CASCADE).
export const websiteSitemapsTable = pgTable(
  "website_sitemaps",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    label: text("label"),
    // pending | crawling | done | error
    status: text("status").notNull().default("pending"),
    pageCount: integer("page_count").notNull().default(0),
    crawledAt: timestamp("crawled_at"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("website_sitemap_unique").on(t.websiteId, t.url),
    index("website_sitemap_site_idx").on(t.websiteId),
  ],
);

export type WebsiteSitemap = typeof websiteSitemapsTable.$inferSelect;

// ── Website page inventory (crawled from sitemaps) ────────────────────────────
// One row per crawled URL. Each page is linked to the sitemap that produced it
// via sitemapId (ON DELETE CASCADE). Powers page-aware AI recommendations.
export const websitePagesTable = pgTable(
  "website_pages",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    sitemapId: integer("sitemap_id").references(() => websiteSitemapsTable.id, {
      onDelete: "cascade",
    }),
    url: text("url").notNull(),
    title: text("title"),
    crawledAt: timestamp("crawled_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("website_page_unique").on(t.websiteId, t.url),
    index("website_page_site_idx").on(t.websiteId),
    index("website_pages_sitemap_idx").on(t.sitemapId),
  ],
);

export const insertWebsitePageSchema = createInsertSchema(websitePagesTable).omit({
  id: true,
  crawledAt: true,
});
export type InsertWebsitePage = z.infer<typeof insertWebsitePageSchema>;
export type WebsitePage = typeof websitePagesTable.$inferSelect;

// ── SERP run ledger (actual DataForSEO spend per executed scan) ───────────────
// One row per executed scan (scheduled or manual). `costUsd` is the real cost
// DataForSEO billed for that run, so reports show true spend, not just estimates.
export const serpRunsTable = pgTable("serp_runs", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id").references(() => websitesTable.id, {
    onDelete: "set null",
  }),
  queries: integer("queries").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  snapshotsWritten: integer("snapshots_written").notNull().default(0),
  triggeredBy: text("triggered_by").notNull().default("manual"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export type SerpRun = typeof serpRunsTable.$inferSelect;

// ── SERP rank snapshots (our + each competitor position per keyword per date) ─
export const serpRankSnapshotsTable = pgTable(
  "serp_rank_snapshots",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    keywordId: integer("keyword_id")
      .notNull()
      .references(() => websitePriorityKeywordsTable.id, { onDelete: "cascade" }),
    snapshotDate: date("snapshot_date").notNull(),
    // The ranking entity's domain (our site's domain when isUs is true).
    entityDomain: text("entity_domain").notNull(),
    isUs: boolean("is_us").notNull().default(false),
    // Organic position; null means not ranking in the tracked window (top 100).
    position: integer("position"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("serp_snapshot_unique").on(t.keywordId, t.entityDomain, t.snapshotDate),
    index("serp_snapshot_site_date_idx").on(t.websiteId, t.snapshotDate),
  ],
);

export const insertSerpSnapshotSchema = createInsertSchema(
  serpRankSnapshotsTable,
).omit({ id: true, createdAt: true });
export type InsertSerpSnapshot = z.infer<typeof insertSerpSnapshotSchema>;
export type SerpSnapshot = typeof serpRankSnapshotsTable.$inferSelect;

// ── SERP feature ownership per keyword (latest snapshot per feature) ──────────
export const serpFeatureOwnershipTable = pgTable(
  "serp_feature_ownership",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    keywordId: integer("keyword_id")
      .notNull()
      .references(() => websitePriorityKeywordsTable.id, { onDelete: "cascade" }),
    snapshotDate: date("snapshot_date").notNull(),
    feature: serpFeatureEnum("feature").notNull(),
    // Domain that owns the feature; null means the feature is absent for the query.
    ownerDomain: text("owner_domain"),
    isUs: boolean("is_us").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("serp_feature_unique").on(t.keywordId, t.feature, t.snapshotDate),
    index("serp_feature_site_date_idx").on(t.websiteId, t.snapshotDate),
  ],
);

export const insertSerpFeatureOwnershipSchema = createInsertSchema(
  serpFeatureOwnershipTable,
).omit({ id: true, createdAt: true });
export type InsertSerpFeatureOwnership = z.infer<
  typeof insertSerpFeatureOwnershipSchema
>;
export type SerpFeatureOwnership = typeof serpFeatureOwnershipTable.$inferSelect;

// ── Claude per-keyword outranking recommendations ────────────────────────────
// One row per keyword per generation. Rebuilt on each fresh generation (old
// rows for the site are replaced). `runId` ties the batch to its ai_runs cost
// row. Positions are a snapshot of the SERP at generation time.
export const serpRecommendationsTable = pgTable(
  "serp_recommendations",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    // Null if the keyword was deleted after the recommendation was generated.
    keywordId: integer("keyword_id").references(() => websitePriorityKeywordsTable.id, {
      onDelete: "set null",
    }),
    keyword: text("keyword").notNull(),
    ourPosition: integer("our_position"),
    targetCompetitorDomain: text("target_competitor_domain"),
    targetCompetitorPosition: integer("target_competitor_position"),
    priority: aiInsightPriorityEnum("priority").notNull().default("medium"),
    summary: text("summary").notNull(),
    // Exact existing page the AI recommends updating (from the crawled sitemap)
    // and the page title it suggests using. Null when no page inventory exists.
    targetPageUrl: text("target_page_url"),
    suggestedTitle: text("suggested_title"),
    actionPlan: jsonb("action_plan").$type<AiActionStep[]>().notNull().default([]),
    // "ranking" = standard outrank recommendation; "featured_snippet" = snippet capture play
    recommendationType: text("recommendation_type").notNull().default("ranking"),
    runId: integer("run_id").references(() => aiRunsTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("serp_reco_site_idx").on(t.websiteId)],
);

export const insertSerpRecommendationSchema = createInsertSchema(
  serpRecommendationsTable,
).omit({ id: true, createdAt: true });
export type InsertSerpRecommendation = z.infer<
  typeof insertSerpRecommendationSchema
>;
export type SerpRecommendation = typeof serpRecommendationsTable.$inferSelect;

// ── Per-step check-off for recommendation action plans ───────────────────────
// One row per completed action-plan step. Each row snapshots the keyword and
// step text so the completion (and the Reports "Completed Work" feed) survives a
// later regeneration that drops/replaces the source recommendation. The link to
// the source recommendation is set to null when that batch is regenerated, while
// the historical completion record is preserved.
export const serpRecommendationStepCompletionsTable = pgTable(
  "serp_recommendation_step_completions",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    recommendationId: integer("recommendation_id").references(
      () => serpRecommendationsTable.id,
      { onDelete: "set null" },
    ),
    keyword: text("keyword").notNull(),
    stepIndex: integer("step_index").notNull(),
    stepText: text("step_text").notNull(),
    actionType: text("action_type"),
    completedBy: text("completed_by"),
    completedAt: timestamp("completed_at").notNull().defaultNow(),
  },
  (t) => [
    // While the source recommendation exists, a (recommendation, step) pair can
    // only be checked off once. After regeneration recommendationId becomes null
    // (NULLs are distinct in Postgres) so historical rows never collide.
    uniqueIndex("serp_step_completion_rec_step_idx").on(
      t.recommendationId,
      t.stepIndex,
    ),
    index("serp_step_completion_site_idx").on(t.websiteId),
  ],
);

export type SerpRecommendationStepCompletion =
  typeof serpRecommendationStepCompletionsTable.$inferSelect;

// ── Per-page focus keyword (the durable SEO anchor for a page) ─────────────────
// Keyed by (website, url) and intentionally SEPARATE from website_pages, which
// is wiped and rebuilt on every sitemap crawl. Focus keywords must survive
// re-crawls and regenerations: they are the SEO anchor the AI must respect
// (never change a page's primary focus keyword — add content instead).
export const websitePageFocusKeywordsTable = pgTable(
  "website_page_focus_keywords",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    focusKeyword: text("focus_keyword").notNull(),
    note: text("note"),
    // "manual" = typed in; "promoted" = chosen from tracked priority keyword.
    source: keywordSourceEnum("source").notNull().default("manual"),
    setByUserId: integer("set_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("website_page_focus_unique").on(t.websiteId, t.url),
    index("website_page_focus_site_idx").on(t.websiteId),
  ],
);

export const insertPageFocusKeywordSchema = createInsertSchema(
  websitePageFocusKeywordsTable,
).omit({ id: true, updatedAt: true });
export type InsertPageFocusKeyword = z.infer<typeof insertPageFocusKeywordSchema>;
export type PageFocusKeyword = typeof websitePageFocusKeywordsTable.$inferSelect;

// ── Declined recommendation log ────────────────────────────────────────────────
// Persists across regenerations (unlike serp_recommendations, which is wiped
// each run) so decline reasons feed back into the next prompt as constraints.
// Snapshots the declined recommendation for the strategy notes Markdown file.
export const serpRecommendationDeclinesTable = pgTable(
  "serp_recommendation_declines",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    targetPageUrl: text("target_page_url"),
    suggestedTitle: text("suggested_title"),
    summary: text("summary"),
    reason: text("reason").notNull(),
    declinedBy: text("declined_by"),
    declinedAt: timestamp("declined_at").notNull().defaultNow(),
  },
  (t) => [index("serp_decline_site_idx").on(t.websiteId)],
);

export type SerpRecommendationDecline =
  typeof serpRecommendationDeclinesTable.$inferSelect;

// ── Competitor's full ranked-keyword profile (DataForSEO Labs discovery) ─────
// One row per (competitor, keyword) discovered via a real, metered DataForSEO
// Labs "Ranked Keywords" call. This is intentionally separate from
// website_priority_keywords: it captures EVERYTHING a competitor ranks for,
// not just the keywords the user chose to track. Re-running discovery
// upserts (refreshes) rows for that competitor; it never fabricates data —
// absence of a row means "not yet discovered", not "doesn't rank".
export const competitorRankedKeywordsTable = pgTable(
  "competitor_ranked_keywords",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    competitorId: integer("competitor_id")
      .notNull()
      .references(() => websiteCompetitorsTable.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    position: integer("position"),
    searchVolume: integer("search_volume"),
    cpc: numeric("cpc", { precision: 10, scale: 2 }),
    competition: numeric("competition", { precision: 4, scale: 3 }),
    url: text("url"),
    // True when this keyword is also in the site's own tracked priority list —
    // the "gap" view in the UI is everything where this is false.
    isTracked: boolean("is_tracked").notNull().default(false),
    discoveredAt: timestamp("discovered_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("competitor_ranked_keyword_unique").on(t.competitorId, t.keyword),
    index("competitor_ranked_keyword_site_idx").on(t.websiteId),
  ],
);

export type CompetitorRankedKeyword = typeof competitorRankedKeywordsTable.$inferSelect;

// ── Per-competitor keyword-discovery run ledger (actual DataForSEO Labs spend) ─
export const competitorKeywordDiscoveryRunsTable = pgTable(
  "competitor_keyword_discovery_runs",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "set null",
    }),
    competitorId: integer("competitor_id").references(() => websiteCompetitorsTable.id, {
      onDelete: "set null",
    }),
    keywordsRequested: integer("keywords_requested").notNull().default(0),
    keywordsReturned: integer("keywords_returned").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
    triggeredByUserId: integer("triggered_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
);
export type CompetitorKeywordDiscoveryRun =
  typeof competitorKeywordDiscoveryRunsTable.$inferSelect;

// ── Per-competitor strategy notes & instructions ──────────────────────────────
// One row per competitor (upserted). Stores freeform strategy notes,
// targeted instructions (who to send the strategy to), and an optional
// assignee from the users table.
export const competitorStrategyNotesTable = pgTable(
  "competitor_strategy_notes",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    competitorId: integer("competitor_id")
      .notNull()
      .unique()
      .references(() => websiteCompetitorsTable.id, { onDelete: "cascade" }),
    notes: text("notes"),
    instructions: text("instructions"),
    assignedToUserId: integer("assigned_to_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    updatedByUserId: integer("updated_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("competitor_strategy_notes_site_idx").on(t.websiteId)],
);

export const insertCompetitorStrategyNoteSchema = createInsertSchema(
  competitorStrategyNotesTable,
).omit({ id: true, updatedAt: true });
export type InsertCompetitorStrategyNote = z.infer<
  typeof insertCompetitorStrategyNoteSchema
>;
export type CompetitorStrategyNote = typeof competitorStrategyNotesTable.$inferSelect;
