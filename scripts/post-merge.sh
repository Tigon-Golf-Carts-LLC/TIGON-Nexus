#!/bin/bash
set -e
pnpm install --frozen-lockfile

# ---------------------------------------------------------------------------
# Idempotent SQL migrations
# These pre-apply schema changes so drizzle-kit push runs non-interactively.
# ---------------------------------------------------------------------------
psql "$DATABASE_URL" << 'SQL'

-- New alert type for weekly keyword movement alerts
ALTER TYPE alert_type ADD VALUE IF NOT EXISTS 'keyword_movement';

-- Drizzle-kit 0.31 introspects pg_indexes (not pg_constraint) for table-level
-- unique declarations. Any constraint created as a UNIQUE CONSTRAINT (rather
-- than a UNIQUE INDEX) shows up as a phantom diff that blocks non-interactive
-- push. Convert all affected constraints to UNIQUE INDEXes idempotently.

ALTER TABLE serp_rank_snapshots    DROP CONSTRAINT IF EXISTS serp_snapshot_unique;
CREATE UNIQUE INDEX IF NOT EXISTS serp_snapshot_unique
  ON serp_rank_snapshots (keyword_id, entity_domain, snapshot_date);

ALTER TABLE serp_feature_ownership DROP CONSTRAINT IF EXISTS serp_feature_unique;
CREATE UNIQUE INDEX IF NOT EXISTS serp_feature_unique
  ON serp_feature_ownership (keyword_id, feature, snapshot_date);

ALTER TABLE website_search_surfaces DROP CONSTRAINT IF EXISTS website_surface_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_surface_unique
  ON website_search_surfaces (website_id, surface);

ALTER TABLE core_web_vitals_samples DROP CONSTRAINT IF EXISTS cwv_sample_unique;
CREATE UNIQUE INDEX IF NOT EXISTS cwv_sample_unique
  ON core_web_vitals_samples (website_id, page_url, device, sample_date);

ALTER TABLE crawl_findings DROP CONSTRAINT IF EXISTS crawl_finding_unique;
CREATE UNIQUE INDEX IF NOT EXISTS crawl_finding_unique
  ON crawl_findings (website_id, crawl_date, issue_type, page_url);

ALTER TABLE structured_data_findings DROP CONSTRAINT IF EXISTS structured_data_unique;
CREATE UNIQUE INDEX IF NOT EXISTS structured_data_unique
  ON structured_data_findings (website_id, crawl_date, page_url, schema_type);

ALTER TABLE ai_crawler_activity DROP CONSTRAINT IF EXISTS ai_crawler_activity_unique;
CREATE UNIQUE INDEX IF NOT EXISTS ai_crawler_activity_unique
  ON ai_crawler_activity (website_id, bot, sample_date);

ALTER TABLE social_post_targets DROP CONSTRAINT IF EXISTS post_platform_unique;
CREATE UNIQUE INDEX IF NOT EXISTS post_platform_unique
  ON social_post_targets (post_id, platform);

ALTER TABLE website_priority_keywords DROP CONSTRAINT IF EXISTS website_keyword_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_keyword_unique
  ON website_priority_keywords (website_id, keyword);

ALTER TABLE website_competitors DROP CONSTRAINT IF EXISTS website_competitor_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_competitor_unique
  ON website_competitors (website_id, domain);

ALTER TABLE website_sitemaps DROP CONSTRAINT IF EXISTS website_sitemap_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_sitemap_unique
  ON website_sitemaps (website_id, url);

ALTER TABLE website_pages DROP CONSTRAINT IF EXISTS website_page_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_page_unique
  ON website_pages (website_id, url);

ALTER TABLE website_page_focus_keywords DROP CONSTRAINT IF EXISTS website_page_focus_unique;
CREATE UNIQUE INDEX IF NOT EXISTS website_page_focus_unique
  ON website_page_focus_keywords (website_id, url);

ALTER TABLE competitor_ranked_keywords DROP CONSTRAINT IF EXISTS competitor_ranked_keyword_unique;
CREATE UNIQUE INDEX IF NOT EXISTS competitor_ranked_keyword_unique
  ON competitor_ranked_keywords (competitor_id, keyword);

-- ad_accounts: PostgreSQL names inline .unique() columns with _key suffix;
-- drizzle-kit generates _unique. Rename so push sees no diff.
ALTER TABLE ad_accounts DROP CONSTRAINT IF EXISTS ad_accounts_external_id_key;
ALTER TABLE ad_accounts DROP CONSTRAINT IF EXISTS ad_accounts_external_id_unique;
ALTER TABLE ad_accounts ADD CONSTRAINT ad_accounts_external_id_unique UNIQUE (external_id);

-- Partial unique index: at-most-one keyword_movement alert per (site, ISO week)
-- enforced at DB level so concurrent cron/manual/sync runs can't double-fire.
CREATE UNIQUE INDEX IF NOT EXISTS keyword_movement_week_dedupe_idx
  ON alerts (dedupe_key)
  WHERE type = 'keyword_movement';

SQL

# Sync any remaining schema changes
pnpm --filter db push-force
