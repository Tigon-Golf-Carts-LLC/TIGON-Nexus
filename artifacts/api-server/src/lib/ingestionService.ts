import {
  db,
  connectionsTable,
  websitesTable,
  websiteDailyMetricsTable,
  websiteTopQueriesTable,
  websiteBreakdownsTable,
  syncJobsTable,
} from "@workspace/db";
import { eq, and, inArray } from "drizzle-orm";
import {
  getValidGoogleAccessToken,
  GoogleTokenRefreshError,
  flagConnectionRefreshError,
} from "./googleAuth";
import { decrypt } from "./crypto";
import { logger } from "./logger";
import { syncSurfacesForSite } from "./searchSurfaceService";
import { alertZeroWorkRun } from "./ingestionWatchdog";

export interface GscIngestionResult {
  jobId: number;
  connectionsScanned: number;
  sitesSynced: number;
  failed: number;
  message: string;
}

interface GscRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

// GSC Search Analytics data lags ~2-3 days; end the window 3 days back so we
// never query a date with no data yet.
const DATA_LAG_DAYS = 3;
const DAILY_WINDOW_DAYS = 90;
const QUERY_WINDOW_DAYS = 28;

function normalizeDomain(raw: string): string {
  return raw
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .replace(/\/+$/, "")
    .trim()
    .toLowerCase();
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

function utcDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// numeric(8,4) caps at ±9999.9999; clamp percentage changes so a tiny baseline
// (e.g. 1 → 400 clicks) can't overflow the column.
function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-9999, Math.min(9999, v));
}

async function listSites(token: string): Promise<string[]> {
  const resp = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Search Console sites list failed (${resp.status})`);
  }
  const data = (await resp.json()) as { siteEntry?: Array<{ siteUrl: string }> };
  return (data.siteEntry ?? []).map((e) => e.siteUrl);
}

async function gscQuery(
  siteUrl: string,
  token: string,
  body: Record<string, unknown>,
): Promise<GscRow[]> {
  const resp = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
      siteUrl,
    )}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!resp.ok) {
    throw new Error(`Search Analytics query failed (${resp.status})`);
  }
  const data = (await resp.json()) as { rows?: GscRow[] };
  return data.rows ?? [];
}

function computeAggregates(dailyRows: GscRow[]) {
  const sorted = [...dailyRows].sort((a, b) =>
    a.keys[0] < b.keys[0] ? -1 : 1,
  );
  const last7 = sorted.slice(-7);
  const prev7 = sorted.slice(-14, -7);
  const sum = (arr: GscRow[], f: (r: GscRow) => number) =>
    arr.reduce((s, r) => s + f(r), 0);

  const clicks7d = Math.round(sum(last7, (r) => r.clicks));
  const impressions7d = Math.round(sum(last7, (r) => r.impressions));
  const ctr7d = impressions7d > 0 ? clicks7d / impressions7d : 0;
  // Impression-weighted average position (matches how GSC reports overall pos).
  const avgPosition7d =
    impressions7d > 0
      ? sum(last7, (r) => r.position * r.impressions) / impressions7d
      : 0;

  const prevClicks = sum(prev7, (r) => r.clicks);
  const prevImpressions = sum(prev7, (r) => r.impressions);
  const clicksChange =
    prevClicks > 0 ? clampPct(((clicks7d - prevClicks) / prevClicks) * 100) : 0;
  const impressionsChange =
    prevImpressions > 0
      ? clampPct(((impressions7d - prevImpressions) / prevImpressions) * 100)
      : 0;

  return {
    clicks7d,
    impressions7d,
    ctr7d: ctr7d.toFixed(4),
    avgPosition7d: avgPosition7d.toFixed(2),
    clicksChange: clicksChange.toFixed(4),
    impressionsChange: impressionsChange.toFixed(4),
  };
}

async function ingestSite(
  website: typeof websitesTable.$inferSelect,
  siteUrl: string,
  token: string,
): Promise<void> {
  const endDate = utcDateStr(daysAgo(DATA_LAG_DAYS));
  const dailyStart = utcDateStr(daysAgo(DATA_LAG_DAYS + DAILY_WINDOW_DAYS - 1));
  const queryStart = utcDateStr(daysAgo(DATA_LAG_DAYS + QUERY_WINDOW_DAYS - 1));

  const dailyRows = await gscQuery(siteUrl, token, {
    startDate: dailyStart,
    endDate,
    dimensions: ["date"],
    rowLimit: 1000,
  });
  const queryRows = await gscQuery(siteUrl, token, {
    startDate: queryStart,
    endDate,
    dimensions: ["query"],
    rowLimit: 25,
  });
  const pageRows = await gscQuery(siteUrl, token, {
    startDate: queryStart,
    endDate,
    dimensions: ["page"],
    rowLimit: 10,
  });
  // query+page breakdown lets us attribute each top query to the page it most
  // often ranks on. Rows are per (query, page) pair, ordered by clicks, so the
  // first pair seen for a query is its top page.
  const queryPageRows = await gscQuery(siteUrl, token, {
    startDate: queryStart,
    endDate,
    dimensions: ["query", "page"],
    rowLimit: 1000,
  });
  const topPageByQuery = new Map<string, string>();
  for (const r of queryPageRows) {
    const q = r.keys[0];
    const p = r.keys[1];
    if (!topPageByQuery.has(q) && p) topPageByQuery.set(q, p);
  }

  const agg = computeAggregates(dailyRows);

  await db.transaction(async (tx) => {
    // Replace this site's GSC daily series with the freshly pulled window.
    await tx
      .delete(websiteDailyMetricsTable)
      .where(
        and(
          eq(websiteDailyMetricsTable.websiteId, website.id),
          eq(websiteDailyMetricsTable.source, "gsc"),
        ),
      );
    if (dailyRows.length > 0) {
      await tx.insert(websiteDailyMetricsTable).values(
        dailyRows.map((r) => ({
          websiteId: website.id,
          date: r.keys[0],
          source: "gsc",
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          ctr: r.ctr.toFixed(4),
          avgPosition: r.position.toFixed(2),
        })),
      );
    }

    await tx
      .delete(websiteTopQueriesTable)
      .where(eq(websiteTopQueriesTable.websiteId, website.id));
    if (queryRows.length > 0) {
      await tx.insert(websiteTopQueriesTable).values(
        queryRows.map((r) => ({
          websiteId: website.id,
          query: r.keys[0],
          page: topPageByQuery.get(r.keys[0]) ?? null,
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          ctr: r.ctr.toFixed(4),
          position: r.position.toFixed(2),
          trend: "stable",
        })),
      );
    }

    await tx
      .delete(websiteBreakdownsTable)
      .where(
        and(
          eq(websiteBreakdownsTable.websiteId, website.id),
          eq(websiteBreakdownsTable.dimension, "top_page"),
        ),
      );
    if (pageRows.length > 0) {
      await tx.insert(websiteBreakdownsTable).values(
        pageRows.map((r) => ({
          websiteId: website.id,
          dimension: "top_page" as const,
          label: r.keys[0],
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          ctr: r.ctr.toFixed(4),
          position: r.position.toFixed(2),
        })),
      );
    }

    await tx
      .update(websitesTable)
      .set({
        gscPropertyUrl: siteUrl,
        clicks7d: agg.clicks7d,
        impressions7d: agg.impressions7d,
        ctr7d: agg.ctr7d,
        avgPosition7d: agg.avgPosition7d,
        clicksChange: agg.clicksChange,
        impressionsChange: agg.impressionsChange,
        dataStatus: "synced",
        lastSynced: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(websitesTable.id, website.id));
  });

  // Derive per-surface breakdown from the freshly updated aggregate metrics.
  await syncSurfacesForSite(website.id);
}

/**
 * Pull real Google Search Console Search Analytics for every connected GSC
 * account and write it against the matching website rows. Resilient per
 * connection and per site so one failure never aborts the whole portfolio.
 *
 * When `jobId` is supplied the run updates that existing sync job (used by the
 * manual /sync/trigger flow); otherwise it creates its own job (cron path).
 *
 * (Helpers below — finalizeSyncJob / describeCloudflareZoneFailure — are shared
 * by all three ingestion runs.)
 */

/**
 * Finalize a sync job, preserving any failure recorded by an earlier ingestion
 * that shares this job id (the sequential "all" path reuses one job across GSC,
 * GA4 and Cloudflare). A job is only "completed" when nothing failed in this run
 * AND no earlier run on the same job recorded a failure. propertiesSynced and
 * error messages accumulate across the shared runs.
 */
async function finalizeSyncJob(
  jobId: number,
  opts: { sitesSynced: number; failures: number; errorMessage: string | null },
): Promise<void> {
  const [current] = await db
    .select()
    .from(syncJobsTable)
    .where(eq(syncJobsTable.id, jobId));

  const priorFailed =
    current?.status === "failed" || current?.errorMessage != null;
  const priorSynced = current?.propertiesSynced ?? 0;
  const priorError = current?.errorMessage ?? null;
  const failedNow = opts.failures > 0;

  const messages = [priorError, opts.errorMessage].filter(
    (m): m is string => !!m,
  );

  await db
    .update(syncJobsTable)
    .set({
      status: priorFailed || failedNow ? "failed" : "completed",
      progress: 100,
      propertiesSynced: priorSynced + opts.sitesSynced,
      errorMessage: messages.length > 0 ? messages.join(" | ") : null,
      completedAt: new Date(),
    })
    .where(eq(syncJobsTable.id, jobId));
}

/**
 * Turn a raw Cloudflare zone-analytics error into an actionable message. The
 * most common cause is an API token that can list zones but lacks the analytics
 * read permission, which Cloudflare reports as a per-zone permission error.
 */
function describeCloudflareZoneFailure(
  raw: string | null,
  count: number,
): string {
  if (raw && /permission/i.test(raw) && /analytics/i.test(raw)) {
    return `Cloudflare API token is missing the "Zone Analytics → Read" permission, so analytics for ${count} zone(s) could not be read. Update the token's permissions in Cloudflare and reconnect.`;
  }
  return raw
    ? `${count} Cloudflare zone(s) failed to sync: ${raw}`
    : `${count} Cloudflare zone(s) failed to sync.`;
}

export async function runGscIngestion(opts?: {
  jobId?: number;
  /** Scope the run to a single website id (per-row sync). */
  websiteId?: number;
}): Promise<GscIngestionResult> {
  let jobId = opts?.jobId;
  if (jobId === undefined) {
    const [job] = await db
      .insert(syncJobsTable)
      .values({
        source: "google_search_console",
        status: "running",
        startedAt: new Date(),
      })
      .returning();
    jobId = job.id;
  } else {
    await db
      .update(syncJobsTable)
      .set({ status: "running", progress: 10 })
      .where(eq(syncJobsTable.id, jobId));
  }

  const connections = await db
    .select()
    .from(connectionsTable)
    .where(
      inArray(connectionsTable.platform, ["google", "google_search_console"]),
    );

  const allWebsites = await db.select().from(websitesTable);
  const websites =
    opts?.websiteId != null
      ? allWebsites.filter((w) => w.id === opts.websiteId)
      : allWebsites;
  const byDomain = new Map(
    websites.map((w) => [normalizeDomain(w.domain), w]),
  );

  const processed = new Set<number>();
  let connectionsScanned = 0;
  let sitesSynced = 0;
  let failed = 0;
  let siteFailures = 0;

  for (const connection of connections) {
    try {
      const token = await getValidGoogleAccessToken(connection);
      const sites = await listSites(token);
      connectionsScanned += 1;

      // Prefer domain properties (sc-domain:) — they aggregate http/https/www
      // so we don't double-ingest the same website from URL-prefix properties.
      sites.sort(
        (a, b) =>
          Number(b.startsWith("sc-domain:")) - Number(a.startsWith("sc-domain:")),
      );

      for (const siteUrl of sites) {
        const website = byDomain.get(normalizeDomain(siteUrl));
        if (!website || processed.has(website.id)) continue;
        try {
          await ingestSite(website, siteUrl, token);
          processed.add(website.id);
          sitesSynced += 1;
        } catch (err) {
          siteFailures += 1;
          logger.warn(
            { err, siteUrl, connectionId: connection.id },
            "GSC site ingestion failed",
          );
        }
      }

      await db
        .update(connectionsTable)
        .set({ lastSynced: new Date(), status: "connected", errorMessage: null })
        .where(eq(connectionsTable.id, connection.id));
    } catch (err) {
      failed += 1;
      if (err instanceof GoogleTokenRefreshError) {
        logger.warn(
          { err, connectionId: connection.id },
          "GSC ingestion: Google token expired or revoked — connection needs reconnecting",
        );
        await flagConnectionRefreshError(
          connection.id,
          "Google token expired or was revoked. Reconnect this account from the Connections page.",
        );
      } else {
        const message = err instanceof Error ? err.message : "Ingestion failed";
        logger.warn(
          { err, connectionId: connection.id },
          "GSC ingestion failed for connection",
        );
        await db
          .update(connectionsTable)
          .set({ status: "error", errorMessage: message })
          .where(eq(connectionsTable.id, connection.id));
      }
    }
  }

  await finalizeSyncJob(jobId, {
    sitesSynced,
    failures: failed + siteFailures,
    errorMessage:
      failed + siteFailures > 0
        ? `Google Search Console: synced ${sitesSynced} property(ies), ${failed + siteFailures} failed.`
        : null,
  });

  // Watchdog: connections are configured but the run synced nothing —
  // ingestion silently stopped (broken tokens, vanished websites, etc).
  // Skipped for single-site runs: one site legitimately having no matching
  // GSC property is not a portfolio-wide outage signal.
  if (opts?.websiteId == null) await alertZeroWorkRun({
    source: "gsc_ingestion",
    configuredCount: connections.length,
    processedCount: sitesSynced,
    configuredNoun: "Google connection(s)",
    detail:
      connectionsScanned === 0
        ? "Every connection failed to authenticate or list properties."
        : "Connections responded but no matching website received data.",
  });

  const message =
    connections.length === 0
      ? "No Google Search Console accounts connected. Connect one first."
      : `Synced ${sitesSynced} site(s) across ${connectionsScanned} connection(s), ${failed} failed.`;

  logger.info(
    { jobId, connectionsScanned, sitesSynced, failed },
    "GSC ingestion complete",
  );

  return { jobId, connectionsScanned, sitesSynced, failed, message };
}

// ── GA4 (Google Analytics 4) ─────────────────────────────────────────────────
// GA4 reporting is fresh (intraday); end the window 1 day back so we only read
// finalized days.
const GA4_LAG_DAYS = 1;
const GA4_WINDOW_DAYS = 90;

interface Ga4PropertySummary {
  property: string; // "properties/123456789"
  displayName: string;
}

async function listGa4Properties(token: string): Promise<Ga4PropertySummary[]> {
  const out: Ga4PropertySummary[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(
      "https://analyticsadmin.googleapis.com/v1beta/accountSummaries",
    );
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      throw new Error(`GA4 accountSummaries failed (${resp.status})`);
    }
    const data = (await resp.json()) as {
      accountSummaries?: Array<{
        propertySummaries?: Array<{ property: string; displayName: string }>;
      }>;
      nextPageToken?: string;
    };
    for (const acct of data.accountSummaries ?? []) {
      for (const p of acct.propertySummaries ?? []) {
        out.push({ property: p.property, displayName: p.displayName });
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

// GA4 properties carry no domain directly — the web data stream's defaultUri is
// the only reliable link back to a website. Returns the first web stream URI.
async function ga4StreamDomain(
  propertyId: string,
  token: string,
): Promise<string | null> {
  const resp = await fetch(
    `https://analyticsadmin.googleapis.com/v1beta/${propertyId}/dataStreams?pageSize=50`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!resp.ok) {
    throw new Error(`GA4 dataStreams failed (${resp.status})`);
  }
  const data = (await resp.json()) as {
    dataStreams?: Array<{ webStreamData?: { defaultUri?: string } }>;
  };
  for (const s of data.dataStreams ?? []) {
    const uri = s.webStreamData?.defaultUri;
    if (uri) return normalizeDomain(uri);
  }
  return null;
}

interface Ga4DailyRow {
  date: string; // ISO YYYY-MM-DD
  sessions: number;
}

async function ga4RunReport(
  propertyId: string,
  token: string,
): Promise<Ga4DailyRow[]> {
  const endDate = utcDateStr(daysAgo(GA4_LAG_DAYS));
  const startDate = utcDateStr(daysAgo(GA4_LAG_DAYS + GA4_WINDOW_DAYS - 1));
  const resp = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/${propertyId}:runReport`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "date" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ dimension: { dimensionName: "date" } }],
        limit: 1000,
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(`GA4 runReport failed (${resp.status})`);
  }
  const data = (await resp.json()) as {
    rows?: Array<{
      dimensionValues?: Array<{ value: string }>;
      metricValues?: Array<{ value: string }>;
    }>;
  };
  return (data.rows ?? []).map((r) => {
    const raw = r.dimensionValues?.[0]?.value ?? ""; // "YYYYMMDD"
    const iso =
      raw.length === 8
        ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
        : raw;
    return {
      date: iso,
      sessions: Math.round(Number(r.metricValues?.[0]?.value ?? 0)),
    };
  });
}

function computeSessionAggregates(rows: Ga4DailyRow[]) {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : 1));
  const last7 = sorted.slice(-7);
  const prev7 = sorted.slice(-14, -7);
  const sum = (arr: Ga4DailyRow[]) => arr.reduce((s, r) => s + r.sessions, 0);
  const sessions7d = sum(last7);
  const prevSessions = sum(prev7);
  const sessionsChange =
    prevSessions > 0
      ? clampPct(((sessions7d - prevSessions) / prevSessions) * 100)
      : 0;
  return { sessions7d, sessionsChange: sessionsChange.toFixed(4) };
}

async function ingestGa4Site(
  website: typeof websitesTable.$inferSelect,
  propertyId: string,
  token: string,
): Promise<void> {
  const rows = await ga4RunReport(propertyId, token);
  const agg = computeSessionAggregates(rows);

  await db.transaction(async (tx) => {
    // Replace this site's GA4 daily series with the freshly pulled window.
    await tx
      .delete(websiteDailyMetricsTable)
      .where(
        and(
          eq(websiteDailyMetricsTable.websiteId, website.id),
          eq(websiteDailyMetricsTable.source, "ga4"),
        ),
      );
    if (rows.length > 0) {
      await tx.insert(websiteDailyMetricsTable).values(
        rows.map((r) => ({
          websiteId: website.id,
          date: r.date,
          source: "ga4",
          sessions: r.sessions,
        })),
      );
    }

    await tx
      .update(websitesTable)
      .set({
        ga4PropertyId: propertyId,
        sessions7d: agg.sessions7d,
        sessionsChange: agg.sessionsChange,
        lastSynced: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(websitesTable.id, website.id));
  });
}

export interface Ga4IngestionResult {
  jobId: number;
  connectionsScanned: number;
  sitesSynced: number;
  failed: number;
  message: string;
}

/**
 * Pull real GA4 session data for every connected Google account and write it
 * against the matching website rows. GA4 properties are mapped to websites via
 * their web data-stream URI. Resilient per connection and per property.
 */
export async function runGa4Ingestion(opts?: {
  jobId?: number;
  /** Scope the run to a single website id (per-row sync). */
  websiteId?: number;
}): Promise<Ga4IngestionResult> {
  let jobId = opts?.jobId;
  if (jobId === undefined) {
    const [job] = await db
      .insert(syncJobsTable)
      .values({
        source: "google_analytics",
        status: "running",
        startedAt: new Date(),
      })
      .returning();
    jobId = job.id;
  } else {
    await db
      .update(syncJobsTable)
      .set({ status: "running", progress: 10 })
      .where(eq(syncJobsTable.id, jobId));
  }

  const connections = await db
    .select()
    .from(connectionsTable)
    .where(inArray(connectionsTable.platform, ["google", "google_analytics"]));

  const allWebsites = await db.select().from(websitesTable);
  const websites =
    opts?.websiteId != null
      ? allWebsites.filter((w) => w.id === opts.websiteId)
      : allWebsites;
  const byDomain = new Map(websites.map((w) => [normalizeDomain(w.domain), w]));

  const processed = new Set<number>();
  let connectionsScanned = 0;
  let sitesSynced = 0;
  let failed = 0;
  let siteFailures = 0;

  for (const connection of connections) {
    try {
      const token = await getValidGoogleAccessToken(connection);
      const properties = await listGa4Properties(token);
      connectionsScanned += 1;

      for (const prop of properties) {
        try {
          const domain = await ga4StreamDomain(prop.property, token);
          if (!domain) continue;
          const website = byDomain.get(domain);
          if (!website || processed.has(website.id)) continue;
          await ingestGa4Site(website, prop.property, token);
          processed.add(website.id);
          sitesSynced += 1;
        } catch (err) {
          siteFailures += 1;
          logger.warn(
            { err, property: prop.property, connectionId: connection.id },
            "GA4 property ingestion failed",
          );
        }
      }

      await db
        .update(connectionsTable)
        .set({ lastSynced: new Date(), status: "connected", errorMessage: null })
        .where(eq(connectionsTable.id, connection.id));
    } catch (err) {
      failed += 1;
      if (err instanceof GoogleTokenRefreshError) {
        logger.warn(
          { err, connectionId: connection.id },
          "GA4 ingestion: Google token expired or revoked — connection needs reconnecting",
        );
        await flagConnectionRefreshError(
          connection.id,
          "Google token expired or was revoked. Reconnect this account from the Connections page.",
        );
      } else {
        const message =
          err instanceof Error ? err.message : "GA4 ingestion failed";
        logger.warn(
          { err, connectionId: connection.id },
          "GA4 ingestion failed for connection",
        );
        await db
          .update(connectionsTable)
          .set({ status: "error", errorMessage: message })
          .where(eq(connectionsTable.id, connection.id));
      }
    }
  }

  await finalizeSyncJob(jobId, {
    sitesSynced,
    failures: failed + siteFailures,
    errorMessage:
      failed + siteFailures > 0
        ? `Google Analytics: synced ${sitesSynced} property(ies), ${failed + siteFailures} failed.`
        : null,
  });

  const message =
    connections.length === 0
      ? "No Google Analytics accounts connected. Connect one first."
      : `Synced ${sitesSynced} GA4 propertie(s) across ${connectionsScanned} connection(s), ${failed} failed.`;

  logger.info(
    { jobId, connectionsScanned, sitesSynced, failed },
    "GA4 ingestion complete",
  );

  return { jobId, connectionsScanned, sitesSynced, failed, message };
}

// ── Cloudflare analytics ─────────────────────────────────────────────────────
// Cloudflare's httpRequests1dGroups daily aggregates lag ~1 day; end one day
// back. Free plans expose ~30 days of daily history.
const CF_LAG_DAYS = 1;

interface CfZone {
  id: string;
  name: string;
}

async function fetchCloudflareZonesWithId(apiToken: string): Promise<CfZone[]> {
  const zones: CfZone[] = [];
  let page = 1;
  const perPage = 50;
  for (;;) {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/zones?per_page=${perPage}&page=${page}`,
      { headers: { Authorization: `Bearer ${apiToken}` } },
    );
    if (!resp.ok) {
      throw new Error(`Cloudflare zones list failed (${resp.status})`);
    }
    const data = (await resp.json()) as {
      result?: Array<{ id: string; name: string }>;
      result_info?: { total_pages?: number };
    };
    for (const z of data.result ?? []) {
      zones.push({ id: z.id, name: normalizeDomain(z.name) });
    }
    const totalPages = data.result_info?.total_pages ?? 1;
    if (page >= totalPages || (data.result ?? []).length === 0) break;
    page += 1;
  }
  return zones;
}

interface CfDailyGroup {
  date: string;
  requests: number;
  cachedRequests: number;
  threats: number;
}

async function cfHttpRequests(
  apiToken: string,
  zoneTag: string,
): Promise<CfDailyGroup[]> {
  const endDate = utcDateStr(daysAgo(CF_LAG_DAYS));
  const startDate = utcDateStr(daysAgo(CF_LAG_DAYS + 6));
  const query = `query($zoneTag:String!,$start:Date!,$end:Date!){
    viewer{
      zones(filter:{zoneTag:$zoneTag}){
        httpRequests1dGroups(limit:14,filter:{date_geq:$start,date_leq:$end},orderBy:[date_ASC]){
          dimensions{date}
          sum{requests cachedRequests threats}
        }
      }
    }
  }`;
  const resp = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      variables: { zoneTag, start: startDate, end: endDate },
    }),
  });
  if (!resp.ok) {
    throw new Error(`Cloudflare GraphQL failed (${resp.status})`);
  }
  const data = (await resp.json()) as {
    errors?: Array<{ message: string }>;
    data?: {
      viewer?: {
        zones?: Array<{
          httpRequests1dGroups?: Array<{
            dimensions?: { date?: string };
            sum?: { requests?: number; cachedRequests?: number; threats?: number };
          }>;
        }>;
      };
    };
  };
  if (data.errors && data.errors.length > 0) {
    throw new Error(`Cloudflare GraphQL: ${data.errors[0].message}`);
  }
  const groups = data.data?.viewer?.zones?.[0]?.httpRequests1dGroups ?? [];
  return groups.map((g) => ({
    date: g.dimensions?.date ?? "",
    requests: Math.round(g.sum?.requests ?? 0),
    cachedRequests: Math.round(g.sum?.cachedRequests ?? 0),
    threats: Math.round(g.sum?.threats ?? 0),
  }));
}

async function ingestCloudflareSite(
  website: typeof websitesTable.$inferSelect,
  zone: CfZone,
  apiToken: string,
): Promise<void> {
  const groups = await cfHttpRequests(apiToken, zone.id);
  const last7 = groups.slice(-7);
  const requests7d = last7.reduce((s, g) => s + g.requests, 0);
  const cached7d = last7.reduce((s, g) => s + g.cachedRequests, 0);
  const threats7d = last7.reduce((s, g) => s + g.threats, 0);
  const cachePercent =
    requests7d > 0 ? ((cached7d / requests7d) * 100).toFixed(2) : null;

  await db
    .update(websitesTable)
    .set({
      cloudflareZoneId: zone.id,
      cfRequests7d: requests7d,
      cfThreatsBlocked7d: threats7d,
      cfCachePercent: cachePercent,
      // Bot-management analytics require a paid Cloudflare plan; leave null
      // rather than fabricate a bot percentage.
      // A site with real Cloudflare analytics counts as synced even if it has no
      // Google Search Console property, so it doesn't stay stuck on "new".
      dataStatus: "synced",
      lastSynced: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(websitesTable.id, website.id));
}

export interface CloudflareIngestionResult {
  jobId: number;
  connectionsScanned: number;
  sitesSynced: number;
  failed: number;
  message: string;
}

/**
 * Pull real Cloudflare HTTP request/threat analytics for every connected
 * Cloudflare account and write it against the matching website rows. Zones are
 * matched to websites by normalized domain. Resilient per connection and zone.
 */
export async function runCloudflareIngestion(opts?: {
  jobId?: number;
  /** Scope the run to a single website id (per-row sync). */
  websiteId?: number;
}): Promise<CloudflareIngestionResult> {
  let jobId = opts?.jobId;
  if (jobId === undefined) {
    const [job] = await db
      .insert(syncJobsTable)
      .values({
        source: "cloudflare",
        status: "running",
        startedAt: new Date(),
      })
      .returning();
    jobId = job.id;
  } else {
    await db
      .update(syncJobsTable)
      .set({ status: "running", progress: 10 })
      .where(eq(syncJobsTable.id, jobId));
  }

  const connections = await db
    .select()
    .from(connectionsTable)
    .where(eq(connectionsTable.platform, "cloudflare"));

  const allWebsites = await db.select().from(websitesTable);
  const websites =
    opts?.websiteId != null
      ? allWebsites.filter((w) => w.id === opts.websiteId)
      : allWebsites;
  const byDomain = new Map(websites.map((w) => [normalizeDomain(w.domain), w]));

  const processed = new Set<number>();
  let connectionsScanned = 0;
  let sitesSynced = 0;
  let failed = 0;
  let zoneFailures = 0;
  // Most recent raw zone error seen across all connections, so the job-level
  // error message can carry the same actionable permission detail.
  let jobZoneError: string | null = null;

  for (const connection of connections) {
    try {
      let apiToken: string;
      try {
        apiToken = decrypt(connection.accessTokenEncrypted);
      } catch {
        throw new Error("Stored credential could not be decrypted");
      }
      const zones = await fetchCloudflareZonesWithId(apiToken);
      connectionsScanned += 1;

      let connZoneFailures = 0;
      let lastZoneError: string | null = null;
      for (const zone of zones) {
        const website = byDomain.get(zone.name);
        if (!website || processed.has(website.id)) continue;
        try {
          await ingestCloudflareSite(website, zone, apiToken);
          processed.add(website.id);
          sitesSynced += 1;
        } catch (err) {
          connZoneFailures += 1;
          zoneFailures += 1;
          lastZoneError =
            err instanceof Error ? err.message : "zone ingestion failed";
          jobZoneError = lastZoneError;
          logger.warn(
            { err, zone: zone.name, connectionId: connection.id },
            "Cloudflare zone ingestion failed",
          );
        }
      }

      if (connZoneFailures > 0) {
        // Zones listed fine but their analytics could not be read (almost always
        // a token-permission problem). Surface it on the connection so the user
        // can see why no Cloudflare data is landing.
        await db
          .update(connectionsTable)
          .set({
            lastSynced: new Date(),
            status: "error",
            errorMessage: describeCloudflareZoneFailure(
              lastZoneError,
              connZoneFailures,
            ),
          })
          .where(eq(connectionsTable.id, connection.id));
      } else {
        await db
          .update(connectionsTable)
          .set({
            lastSynced: new Date(),
            status: "connected",
            errorMessage: null,
          })
          .where(eq(connectionsTable.id, connection.id));
      }
    } catch (err) {
      failed += 1;
      const message =
        err instanceof Error ? err.message : "Cloudflare ingestion failed";
      logger.warn(
        { err, connectionId: connection.id },
        "Cloudflare ingestion failed for connection",
      );
      await db
        .update(connectionsTable)
        .set({ status: "error", errorMessage: message })
        .where(eq(connectionsTable.id, connection.id));
    }
  }

  await finalizeSyncJob(jobId, {
    sitesSynced,
    failures: failed + zoneFailures,
    errorMessage:
      zoneFailures > 0
        ? describeCloudflareZoneFailure(jobZoneError, zoneFailures)
        : failed > 0
          ? `Cloudflare: ${failed} connection(s) failed to sync.`
          : null,
  });

  const message =
    connections.length === 0
      ? "No Cloudflare accounts connected. Connect one first."
      : `Synced ${sitesSynced} zone(s) across ${connectionsScanned} connection(s), ${failed} failed.`;

  logger.info(
    { jobId, connectionsScanned, sitesSynced, failed },
    "Cloudflare ingestion complete",
  );

  return { jobId, connectionsScanned, sitesSynced, failed, message };
}
