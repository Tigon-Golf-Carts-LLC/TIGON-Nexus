import {
  db,
  usersTable,
  dataSourceSettingsTable,
  auditLogsTable,
} from "@workspace/db";
import { asc } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 6 (Roles, audit logs, exports, polish):
 * per-data-source sync settings with seeded API quota meters, plus a spread of
 * audit log entries across connections, syncs, posts, and role changes.
 *
 * Re-running is safe — it clears and re-inserts the Phase 6 tables.
 */

type SourceSeed = {
  source: string;
  label: string;
  syncFrequency: "manual" | "hourly" | "every_6h" | "every_12h" | "daily";
  quotaUsed: number;
  quotaLimit: number;
};

const DATA_SOURCES: SourceSeed[] = [
  { source: "google_search_console", label: "Google Search Console", syncFrequency: "every_6h", quotaUsed: 14200, quotaLimit: 25000 },
  { source: "google_analytics", label: "Google Analytics 4", syncFrequency: "every_6h", quotaUsed: 18800, quotaLimit: 25000 },
  { source: "cloudflare", label: "Cloudflare", syncFrequency: "hourly", quotaUsed: 4300, quotaLimit: 100000 },
  { source: "bing", label: "Bing Webmaster Tools", syncFrequency: "daily", quotaUsed: 620, quotaLimit: 10000 },
  { source: "yandex", label: "Yandex Webmaster", syncFrequency: "daily", quotaUsed: 210, quotaLimit: 5000 },
  { source: "youtube", label: "YouTube Data API", syncFrequency: "every_12h", quotaUsed: 7400, quotaLimit: 10000 },
  { source: "merchant_center", label: "Google Merchant Center", syncFrequency: "every_12h", quotaUsed: 1900, quotaLimit: 20000 },
];

type AuditSeed = {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  metadata?: Record<string, unknown>;
  hoursAgo: number;
  bySystem?: boolean;
};

const AUDIT_EVENTS: AuditSeed[] = [
  { action: "sync.completed", entityType: "sync_job", entityId: "1041", summary: "Scheduled sync completed for google search console (312 properties)", metadata: { source: "google_search_console", properties: 312 }, hoursAgo: 2, bySystem: true },
  { action: "post.published", entityType: "social_post", entityId: "1", summary: 'Published "Spring Fairway Sale" to 4 platform(s)', metadata: { platforms: ["meta", "x", "linkedin", "youtube"] }, hoursAgo: 5 },
  { action: "connection.reconnected", entityType: "connection", entityId: "7", summary: 'Reconnected cloudflare account "Tigon Edge"', metadata: { platform: "cloudflare" }, hoursAgo: 9 },
  { action: "sync.triggered", entityType: "sync_job", entityId: "1039", summary: "Triggered manual sync for google analytics", metadata: { source: "google_analytics" }, hoursAgo: 11 },
  { action: "user.role_changed", entityType: "user", entityId: "3", summary: "Changed role for analyst@tigongolfcarts.com to analyst", metadata: { from: "viewer", to: "analyst" }, hoursAgo: 26 },
  { action: "post.scheduled", entityType: "social_post", entityId: "4", summary: 'Post "Custom Build Showcase" moved to scheduled', metadata: { from: "approved", to: "scheduled" }, hoursAgo: 30 },
  { action: "data_source.updated", entityType: "data_source", entityId: "cloudflare", summary: "Updated sync settings for Cloudflare", metadata: { syncFrequency: "hourly", enabled: true }, hoursAgo: 34 },
  { action: "connection.disconnected", entityType: "connection", entityId: "12", summary: 'Disconnected bing account "Tigon Bing"', metadata: { platform: "bing" }, hoursAgo: 40 },
  { action: "sync.completed", entityType: "sync_job", entityId: "1035", summary: "Scheduled sync completed for cloudflare (44 zones)", metadata: { source: "cloudflare", properties: 44 }, hoursAgo: 48, bySystem: true },
  { action: "post.approved", entityType: "social_post", entityId: "7", summary: 'Post "Service Department Spotlight" moved to approved', metadata: { from: "draft", to: "approved" }, hoursAgo: 52 },
  { action: "post.published", entityType: "social_post", entityId: "2", summary: 'Published "Lithium Battery Upgrade" to 3 platform(s)', metadata: { platforms: ["meta", "x", "linkedin"] }, hoursAgo: 60 },
  { action: "connection.reconnected", entityType: "connection", entityId: "4", summary: 'Reconnected google_search_console account "Tigon SEO"', metadata: { platform: "google_search_console" }, hoursAgo: 72 },
  { action: "user.role_changed", entityType: "user", entityId: "5", summary: "Changed role for publisher@tigongolfcarts.com to publisher", metadata: { from: "viewer", to: "publisher" }, hoursAgo: 96 },
  { action: "sync.completed", entityType: "sync_job", entityId: "1020", summary: "Scheduled sync completed for google analytics (298 properties)", metadata: { source: "google_analytics", properties: 298 }, hoursAgo: 120, bySystem: true },
  { action: "data_source.updated", entityType: "data_source", entityId: "bing", summary: "Updated sync settings for Bing Webmaster Tools", metadata: { syncFrequency: "daily", enabled: true }, hoursAgo: 144 },
];

async function seedPhase6(): Promise<void> {
  const admin =
    (await db.query.usersTable.findFirst({ orderBy: asc(usersTable.id) })) ?? null;

  // Reset Phase 6 tables.
  await db.delete(auditLogsTable);
  await db.delete(dataSourceSettingsTable);

  const now = Date.now();
  const hourMs = 60 * 60 * 1000;
  // Quotas reset at the next UTC midnight.
  const reset = new Date(now);
  reset.setUTCHours(24, 0, 0, 0);

  await db.insert(dataSourceSettingsTable).values(
    DATA_SOURCES.map((s, i) => ({
      source: s.source,
      label: s.label,
      syncFrequency: s.syncFrequency,
      enabled: true,
      lastSyncAt: new Date(now - (i + 1) * hourMs),
      quotaUsed: s.quotaUsed,
      quotaLimit: s.quotaLimit,
      quotaResetAt: reset,
      updatedByUserId: admin?.id ?? null,
    })),
  );

  // Insert with explicit timestamps so the log spans the past week.
  await db.insert(auditLogsTable).values(
    AUDIT_EVENTS.map((e) => ({
      actorUserId: e.bySystem ? null : admin?.id ?? null,
      actorEmail: e.bySystem ? null : admin?.email ?? null,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      summary: e.summary,
      metadata: e.metadata ?? null,
      createdAt: new Date(now - e.hoursAgo * hourMs),
    })),
  );

  console.log(
    `Phase 6 seed complete: ${DATA_SOURCES.length} data sources, ${AUDIT_EVENTS.length} audit log entries.`,
  );
}

seedPhase6()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Phase 6 seed failed:", err);
    process.exit(1);
  });
