import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  boolean,
  date,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { usersTable } from "./users";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// ── Enums ────────────────────────────────────────────────────────────────────
export const cwvDeviceEnum = pgEnum("cwv_device", ["mobile", "desktop"]);

// Core Web Vitals rating, worst-of-the-three for a page sample.
export const cwvStatusEnum = pgEnum("cwv_status", [
  "good",
  "needs_improvement",
  "poor",
]);

export const crawlIssueTypeEnum = pgEnum("crawl_issue_type", [
  "broken_link",
  "redirect_chain",
  "missing_title",
  "duplicate_title",
  "missing_meta_description",
  "duplicate_meta_description",
  "missing_h1",
  "noindex_with_traffic",
  "orphan_page",
  "oversized_image",
]);

export const findingSeverityEnum = pgEnum("finding_severity", [
  "critical",
  "high",
  "medium",
  "low",
]);

export const structuredDataTypeEnum = pgEnum("structured_data_type", [
  "product",
  "local_business",
  "faq",
  "review",
  "breadcrumb",
  "organization",
]);

export const structuredDataStatusEnum = pgEnum("structured_data_status", [
  "valid",
  "warning",
  "error",
]);

// ── Per-site technical config (1:1 with website) ─────────────────────────────
export const websiteTechnicalConfigTable = pgTable("website_technical_config", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .unique()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  crawlDepth: integer("crawl_depth").notNull().default(3),
  crawlRatePerMin: integer("crawl_rate_per_min").notNull().default(60),
  enabled: boolean("enabled").notNull().default(true),
  lastCrawledAt: timestamp("last_crawled_at"),
  // Per-site technical health sub-score (0-100), recomputed each crawl.
  technicalScore: integer("technical_score"),
  lastScoredAt: timestamp("last_scored_at"),
  updatedByUserId: integer("updated_by_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertTechnicalConfigSchema = createInsertSchema(
  websiteTechnicalConfigTable,
).omit({ id: true, updatedAt: true });
export type InsertTechnicalConfig = z.infer<typeof insertTechnicalConfigSchema>;
export type TechnicalConfig = typeof websiteTechnicalConfigTable.$inferSelect;

// ── Core Web Vitals samples (per page, per device, per date) ─────────────────
export const coreWebVitalsSamplesTable = pgTable(
  "core_web_vitals_samples",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    pageUrl: text("page_url").notNull(),
    device: cwvDeviceEnum("device").notNull().default("mobile"),
    sampleDate: date("sample_date").notNull(),
    lcpMs: integer("lcp_ms").notNull(),
    inpMs: integer("inp_ms").notNull(),
    cls: numeric("cls", { precision: 5, scale: 3 }).notNull().default("0"),
    status: cwvStatusEnum("status").notNull().default("good"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cwv_sample_unique").on(t.websiteId, t.pageUrl, t.device, t.sampleDate),
    index("cwv_sample_site_date_idx").on(t.websiteId, t.sampleDate),
  ],
);

export const insertCwvSampleSchema = createInsertSchema(
  coreWebVitalsSamplesTable,
).omit({ id: true, createdAt: true });
export type InsertCwvSample = z.infer<typeof insertCwvSampleSchema>;
export type CwvSample = typeof coreWebVitalsSamplesTable.$inferSelect;

// ── Crawl findings (on-page / link issues) ───────────────────────────────────
export const crawlFindingsTable = pgTable(
  "crawl_findings",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    crawlDate: date("crawl_date").notNull(),
    issueType: crawlIssueTypeEnum("issue_type").notNull(),
    severity: findingSeverityEnum("severity").notNull(),
    pageUrl: text("page_url").notNull(),
    detail: text("detail").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("crawl_finding_unique").on(
      t.websiteId,
      t.crawlDate,
      t.issueType,
      t.pageUrl,
    ),
    index("crawl_finding_site_date_idx").on(t.websiteId, t.crawlDate),
    index("crawl_finding_severity_idx").on(t.websiteId, t.severity),
  ],
);

export const insertCrawlFindingSchema = createInsertSchema(
  crawlFindingsTable,
).omit({ id: true, createdAt: true });
export type InsertCrawlFinding = z.infer<typeof insertCrawlFindingSchema>;
export type CrawlFinding = typeof crawlFindingsTable.$inferSelect;

// ── Structured-data validation results ───────────────────────────────────────
export const structuredDataFindingsTable = pgTable(
  "structured_data_findings",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websitesTable.id, { onDelete: "cascade" }),
    crawlDate: date("crawl_date").notNull(),
    pageUrl: text("page_url").notNull(),
    schemaType: structuredDataTypeEnum("schema_type").notNull(),
    status: structuredDataStatusEnum("status").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("structured_data_unique").on(
      t.websiteId,
      t.crawlDate,
      t.pageUrl,
      t.schemaType,
    ),
    index("structured_data_site_date_idx").on(t.websiteId, t.crawlDate),
  ],
);

export const insertStructuredDataFindingSchema = createInsertSchema(
  structuredDataFindingsTable,
).omit({ id: true, createdAt: true });
export type InsertStructuredDataFinding = z.infer<
  typeof insertStructuredDataFindingSchema
>;
export type StructuredDataFinding = typeof structuredDataFindingsTable.$inferSelect;
