/**
 * Ingestion watchdog — raises alerts when live data ingestion silently stops.
 *
 * Two failure modes (both observed after the Aug 2026 prod data loss, when
 * scheduled jobs kept reporting "completed" while doing nothing):
 *
 * 1. Zero-work runs: a scheduled job finishes having processed zero
 *    sites/connections even though work was configured. Each ingestion run
 *    calls `alertZeroWorkRun` after it finishes.
 * 2. Stale data: no fresh daily metrics have arrived for a website in
 *    STALE_METRICS_DAYS+ days even though it has historical data. Checked by
 *    `runStaleDataCheck` on a daily cron.
 *
 * Alerts flow through the existing alert system (in-app deliveries, Alerts
 * page, notification preferences) via `createAlert`, with dedupe keys so an
 * open alert is never duplicated.
 */
import {
  db,
  websiteDailyMetricsTable,
  websitesTable,
  syncJobsTable,
  connectionsTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { createAlert } from "./alertService";
import { logger } from "./logger";

/**
 * Days without fresh daily metrics before a website counts as stale, beyond
 * the reporting lag. GSC data is deliberately ingested with a 3-day lag
 * (`DATA_LAG_DAYS` in ingestionService), so a healthy site's latest metric row
 * is always ~3 days old. Staleness therefore starts counting only past that
 * expected lag: latest row must be MAX_EXPECTED_LAG_DAYS + STALE_METRICS_DAYS
 * or more days old before we alert.
 */
export const STALE_METRICS_DAYS = 3;
/** Largest source reporting lag (GSC = 3 days; GA4/CF = 1). */
export const MAX_EXPECTED_LAG_DAYS = 3;
/** Effective age (in days) at which metrics are considered stale. */
export const STALE_THRESHOLD_DAYS = MAX_EXPECTED_LAG_DAYS + STALE_METRICS_DAYS;
/**
 * Days after a website is added before "it never got any metrics" counts as a
 * problem (initial ingestion needs a couple of scheduled passes plus the lag).
 */
export const ONBOARDING_GRACE_DAYS = 7;

/**
 * Pure decision: a website with NO metric rows is overdue when a metrics
 * source is connected and the site was added long enough ago that initial
 * ingestion should have happened.
 */
export function isNeverIngestedOverdue(
  createdAt: Date,
  now: Date,
  hasMetricsConnection: boolean,
  graceDays: number = ONBOARDING_GRACE_DAYS,
): boolean {
  if (!hasMetricsConnection) return false;
  const ageDays = (now.getTime() - createdAt.getTime()) / 86_400_000;
  return ageDays >= graceDays;
}

/**
 * Idempotent startup migration: make sure the `ingestion_stalled` value exists
 * in the `alert_type` Postgres enum. drizzle-kit push cannot add enum values
 * non-interactively, so without this the watchdog's alert inserts would fail
 * against a database created before this feature (e.g. production) — exactly
 * the silent failure this watchdog exists to prevent. Runs autocommit (ALTER
 * TYPE ... ADD VALUE cannot run inside a transaction on older Postgres).
 */
let ensured: Promise<void> | null = null;
export function ensureIngestionAlertType(): Promise<void> {
  ensured ??= db
    .execute(
      sql`ALTER TYPE alert_type ADD VALUE IF NOT EXISTS 'ingestion_stalled' BEFORE 'test'`,
    )
    .then(() => undefined)
    .catch((err) => {
      ensured = null; // allow retry on next call
      throw err;
    });
  return ensured;
}

export type ZeroWorkSource = "serp_tracker" | "technical_crawler" | "gsc_ingestion";

const SOURCE_LABEL: Record<ZeroWorkSource, string> = {
  serp_tracker: "SERP tracking",
  technical_crawler: "Technical SEO crawl",
  gsc_ingestion: "Google Search Console ingestion",
};

/**
 * Pure decision: a run is "zero-work" when work was configured but nothing
 * was processed. (Zero configured work — e.g. no site due this pass — is
 * legitimate and must NOT alert.)
 */
export function isZeroWorkRun(configuredCount: number, processedCount: number): boolean {
  return configuredCount > 0 && processedCount === 0;
}

/**
 * Pure decision: metrics are stale when the latest date is STALE_THRESHOLD_DAYS
 * (expected reporting lag + allowed staleness) or more days before "today"
 * (UTC date strings, YYYY-MM-DD).
 */
export function isStaleDate(
  latestDate: string,
  today: string,
  thresholdDays: number = STALE_THRESHOLD_DAYS,
): boolean {
  const latest = Date.parse(`${latestDate}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(latest) || Number.isNaN(now)) return false;
  const ageDays = (now - latest) / 86_400_000;
  return ageDays >= thresholdDays;
}

/**
 * Raise an alert if a scheduled run processed zero sites/connections while
 * work was configured. Dedupe key is per source (no date) so an open alert
 * stays open instead of re-firing every pass; once the team resolves it, a
 * later zero-work run re-raises it.
 */
export async function alertZeroWorkRun(input: {
  source: ZeroWorkSource;
  configuredCount: number;
  processedCount: number;
  configuredNoun: string; // e.g. "site(s) due", "connection(s)"
  detail?: string;
}): Promise<void> {
  if (!isZeroWorkRun(input.configuredCount, input.processedCount)) return;
  try {
    await ensureIngestionAlertType();
    const label = SOURCE_LABEL[input.source];
    await createAlert({
      type: "ingestion_stalled",
      severity: "high",
      title: `${label} run did no work`,
      message:
        `A scheduled ${label} run completed without processing anything: ` +
        `${input.configuredCount} ${input.configuredNoun} configured, 0 processed.` +
        (input.detail ? ` ${input.detail}` : "") +
        " Live data ingestion may have silently stopped — check connections and recent sync jobs.",
      metric: "processed",
      value: 0,
      baseline: input.configuredCount,
      payload: {
        source: input.source,
        configuredCount: input.configuredCount,
      },
      dedupeKey: `ingestion_stalled:${input.source}`,
    });
  } catch (err) {
    logger.error({ err, source: input.source }, "Failed to raise zero-work ingestion alert");
  }
}

/**
 * Daily stale-data check: any website that has historical daily metrics but
 * nothing fresh in STALE_METRICS_DAYS+ days gets an alert. Records the run in
 * the sync-jobs ledger like the other detection jobs.
 */
export async function runStaleDataCheck(opts?: {
  actor?: { userId?: number | null; email?: string | null };
}): Promise<number> {
  const [job] = await db
    .insert(syncJobsTable)
    .values({ source: "ingestion_watchdog", status: "running", startedAt: new Date() })
    .returning();

  let created = 0;
  try {
    await ensureIngestionAlertType();
    // GSC is the canonical live-ingestion source (and what the lag threshold
    // is calibrated for) — a fresh GA4/Cloudflare row must not mask a stalled
    // GSC pipeline, so freshness is judged on GSC rows only.
    const rows = await db
      .select({
        websiteId: websiteDailyMetricsTable.websiteId,
        latestDate: sql<string>`max(${websiteDailyMetricsTable.date})`,
      })
      .from(websiteDailyMetricsTable)
      .where(eq(websiteDailyMetricsTable.source, "gsc"))
      .groupBy(websiteDailyMetricsTable.websiteId);

    const today = new Date().toISOString().slice(0, 10);
    const now = new Date();
    const latestById = new Map(rows.map((r) => [r.websiteId, r.latestDate]));

    // Per-site staleness: sites that HAVE metrics but nothing fresh.
    for (const row of rows) {
      try {
        if (!isStaleDate(row.latestDate, today)) continue;
        const [site] = await db
          .select({ domain: websitesTable.domain })
          .from(websitesTable)
          .where(eq(websitesTable.id, row.websiteId));
        const domain = site?.domain ?? `site #${row.websiteId}`;
        const ageDays = Math.floor(
          (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${row.latestDate}T00:00:00Z`)) /
            86_400_000,
        );
        const alert = await createAlert(
          {
            type: "ingestion_stalled",
            severity: "high",
            websiteId: row.websiteId,
            title: `No fresh metrics for ${domain}`,
            message:
              `${domain} has received no new daily metrics for ${ageDays} day(s) ` +
              `(latest: ${row.latestDate}; sources normally report with up to a ` +
              `${MAX_EXPECTED_LAG_DAYS}-day lag). Ingestion may have silently stopped — ` +
              "check the Google connection and recent sync jobs.",
            metric: "days_stale",
            value: ageDays,
            baseline: STALE_THRESHOLD_DAYS,
            payload: { latestDate: row.latestDate },
            dedupeKey: `ingestion_stalled:stale:${row.websiteId}`,
          },
          opts?.actor,
        );
        if (alert) created++;
      } catch (err) {
        // One site failing must not abort evaluation of the rest.
        logger.warn({ err, websiteId: row.websiteId }, "Stale check failed for site");
      }
    }

    // Never-ingested sites: a website that has NEVER received a metric row is
    // invisible to the per-site check above, yet "connected property no longer
    // matches / initial ingestion failed" is a classic silent failure. Only
    // meaningful when a metrics source is actually connected, and only after
    // an onboarding grace period so new sites don't false-positive. Raised as
    // ONE portfolio-level alert (not per site) since intentionally unconnected
    // sites are common and a per-site flood would drown real alerts.
    const gscConnections = await db
      .select({ id: connectionsTable.id })
      .from(connectionsTable)
      .where(inArray(connectionsTable.platform, ["google", "google_search_console"]));
    const allSites = await db
      .select({
        id: websitesTable.id,
        domain: websitesTable.domain,
        createdAt: websitesTable.createdAt,
      })
      .from(websitesTable);
    const neverIngested = allSites.filter(
      (s) =>
        !latestById.has(s.id) &&
        isNeverIngestedOverdue(s.createdAt, now, gscConnections.length > 0),
    );
    if (neverIngested.length > 0) {
      const sample = neverIngested.slice(0, 5).map((s) => s.domain);
      const alert = await createAlert(
        {
          type: "ingestion_stalled",
          severity: "medium",
          title: `${neverIngested.length} website(s) have never received metrics`,
          message:
            `${neverIngested.length} website(s) added over ${ONBOARDING_GRACE_DAYS} days ago ` +
            `have never received any daily metrics despite a Google connection being ` +
            `configured (e.g. ${sample.join(", ")}${neverIngested.length > 5 ? ", …" : ""}). ` +
            "If these sites should be reporting, check that their Search Console properties " +
            "are accessible from the connected account.",
          metric: "sites_without_metrics",
          value: neverIngested.length,
          baseline: 0,
          payload: { websiteIds: neverIngested.map((s) => s.id).slice(0, 100) },
          dedupeKey: "ingestion_stalled:never_ingested",
        },
        opts?.actor,
      );
      if (alert) created++;
    }

    await db
      .update(syncJobsTable)
      .set({ status: "completed", progress: 100, completedAt: new Date() })
      .where(eq(syncJobsTable.id, job.id));
  } catch (err) {
    logger.error({ err }, "Stale-data ingestion check failed");
    await db
      .update(syncJobsTable)
      .set({
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Stale-data check failed",
        completedAt: new Date(),
      })
      .where(eq(syncJobsTable.id, job.id));
  }

  logger.info({ created }, "Ingestion stale-data check complete");
  return created;
}
