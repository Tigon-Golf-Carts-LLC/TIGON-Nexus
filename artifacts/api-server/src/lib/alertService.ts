import {
  db,
  alertsTable,
  alertDeliveriesTable,
  notificationPreferencesTable,
  uptimeChecksTable,
  usersTable,
  websitesTable,
  websiteDailyMetricsTable,
  connectionsTable,
  socialPostTargetsTable,
  syncJobsTable,
  appSettingsTable,
  type NotificationPreference,
} from "@workspace/db";
import { and, eq, desc, gte, inArray, sql, ne, lt } from "drizzle-orm";
import { logger } from "./logger";
import { writeAuditLog } from "./auditLog";
import { decrypt } from "./crypto";

export const SLACK_WEBHOOK_KEY = "slack_webhook_url";

export type Severity = "critical" | "high" | "medium" | "low" | "info";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

export type AlertType = (typeof alertsTable.$inferInsert)["type"];

export interface CreateAlertInput {
  type: AlertType;
  severity: Severity;
  websiteId?: number | null;
  title: string;
  message: string;
  metric?: string | null;
  value?: number | null;
  baseline?: number | null;
  deviation?: number | null;
  payload?: Record<string, unknown> | null;
  dedupeKey?: string | null;
}

// ── Deterministic helpers (uptime simulation) ────────────────────────────────
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function numOrNull(v: number | null | undefined): string | null {
  return v == null || Number.isNaN(v) ? null : v.toFixed(2);
}

async function getSlackWebhookUrl(): Promise<string | null> {
  try {
    const row = await db.query.appSettingsTable.findFirst({
      where: eq(appSettingsTable.key, SLACK_WEBHOOK_KEY),
    });
    if (!row?.valueEncrypted) return null;
    return decrypt(row.valueEncrypted);
  } catch (err) {
    logger.error({ err }, "Failed to read Slack webhook setting");
    return null;
  }
}

export interface DeliveryChannelDecision {
  inApp: boolean;
  email: boolean;
  slack: boolean;
}

/**
 * Decide which channels a single user should be notified on for an alert.
 * Returns null when the user should receive nothing (filtered out by min
 * severity, a muted type, or a starred-sites-only preference).
 *
 * Channel defaults follow each user's saved notification preferences. The one
 * escalation: a critical `backup_integrity` failure is a data-insurance event
 * that admins must not miss, so an admin who has NOT configured any preferences
 * is opted into email + Slack by default (un-configured non-admins still get
 * in-app only). An admin who HAS saved preferences keeps full control — their
 * explicit channel choices (including turning email/Slack off) are respected.
 */
export function resolveUserDeliveryChannels(args: {
  alertType: AlertType;
  alertSeverity: Severity;
  alertWebsiteId: number | null;
  isAdmin: boolean;
  pref: NotificationPreference | undefined;
  isStarredSite: boolean;
}): DeliveryChannelDecision | null {
  const { alertType, alertSeverity, alertWebsiteId, isAdmin, pref, isStarredSite } =
    args;

  const sevRank = SEVERITY_RANK[alertSeverity] ?? 0;
  const minSeverity = (pref?.minSeverity as Severity) ?? "medium";
  const mutedTypes = pref?.mutedTypes ?? [];
  const starredOnly = pref?.starredSitesOnly ?? false;

  if (sevRank < (SEVERITY_RANK[minSeverity] ?? 0)) return null;
  if (mutedTypes.includes(alertType)) return null;
  if (starredOnly && (alertWebsiteId == null || !isStarredSite)) return null;

  // Escalate un-configured admins onto email + Slack for backup-integrity
  // failures so a broken backup pipeline always reaches someone who can act.
  const adminBackupBoost =
    isAdmin && pref == null && alertType === "backup_integrity";

  return {
    inApp: pref?.channelInApp ?? true,
    email: pref?.channelEmail ?? adminBackupBoost,
    slack: pref?.channelSlack ?? adminBackupBoost,
  };
}

/**
 * Fan an alert out to every user according to their notification preferences.
 * Email/Slack delivery is simulated — we record a delivery row but never make a
 * live outbound call (per product decision; all data is seeded/deterministic).
 */
async function fanoutDelivery(alert: typeof alertsTable.$inferSelect): Promise<void> {
  try {
    const [users, prefRows, starredSites, slackUrl] = await Promise.all([
      db
        .select({
          id: usersTable.id,
          email: usersTable.email,
          role: usersTable.role,
        })
        .from(usersTable),
      db.select().from(notificationPreferencesTable),
      db
        .select({ id: websitesTable.id })
        .from(websitesTable)
        .where(eq(websitesTable.starred, true)),
      getSlackWebhookUrl(),
    ]);

    const prefByUser = new Map(prefRows.map((p) => [p.userId, p]));
    const starredIds = new Set(starredSites.map((s) => s.id));

    const deliveries: (typeof alertDeliveriesTable.$inferInsert)[] = [];

    for (const user of users) {
      const pref = prefByUser.get(user.id);
      const decision = resolveUserDeliveryChannels({
        alertType: alert.type,
        alertSeverity: alert.severity as Severity,
        alertWebsiteId: alert.websiteId,
        isAdmin: user.role === "admin",
        pref,
        isStarredSite: alert.websiteId != null && starredIds.has(alert.websiteId),
      });
      if (!decision) continue;

      if (decision.inApp) {
        deliveries.push({
          alertId: alert.id,
          userId: user.id,
          channel: "in_app",
          status: "sent",
        });
      }
      if (decision.email) {
        deliveries.push({
          alertId: alert.id,
          userId: user.id,
          channel: "email",
          status: "sent",
          detail: `Simulated email to ${user.email}`,
        });
      }
      if (decision.slack) {
        deliveries.push({
          alertId: alert.id,
          userId: user.id,
          channel: "slack",
          status: slackUrl ? "sent" : "skipped",
          detail: slackUrl
            ? "Simulated Slack webhook delivery"
            : "No Slack webhook configured",
        });
      }
    }

    if (deliveries.length > 0) {
      await db.insert(alertDeliveriesTable).values(deliveries);
    }
  } catch (err) {
    logger.error({ err, alertId: alert.id }, "Alert fan-out failed");
  }
}

/**
 * Create an alert (with de-duplication) and fan it out to users.
 * Returns the created alert, or null if a matching open alert already exists.
 */
export async function createAlert(
  input: CreateAlertInput,
  actor?: { userId?: number | null; email?: string | null },
): Promise<typeof alertsTable.$inferSelect | null> {
  const dedupeKey = input.dedupeKey ?? `${input.type}:${input.websiteId ?? "portfolio"}`;

  const existing = await db
    .select({ id: alertsTable.id })
    .from(alertsTable)
    .where(
      and(
        eq(alertsTable.dedupeKey, dedupeKey),
        ne(alertsTable.status, "resolved"),
      ),
    )
    .limit(1);

  if (existing.length > 0) return null;

  const [alert] = await db
    .insert(alertsTable)
    .values({
      type: input.type,
      severity: input.severity,
      websiteId: input.websiteId ?? null,
      title: input.title,
      message: input.message,
      metric: input.metric ?? null,
      value: numOrNull(input.value),
      baseline: numOrNull(input.baseline),
      deviation: numOrNull(input.deviation),
      payload: input.payload ?? null,
      dedupeKey,
    })
    .returning();

  await writeAuditLog({
    actorUserId: actor?.userId ?? null,
    actorEmail: actor?.email ?? null,
    action: "alert.created",
    entityType: "alert",
    entityId: alert.id,
    summary: `${input.severity.toUpperCase()} alert: ${input.title}`,
    metadata: { type: input.type, websiteId: input.websiteId ?? null },
  });

  await fanoutDelivery(alert);
  return alert;
}

/**
 * Resolve every non-resolved alert with the given dedupe key. Used by
 * self-healing checks (e.g. backup staleness) so an open alert stops re-firing
 * once the underlying condition clears. Returns the number of alerts resolved.
 */
export async function resolveAlertsByDedupeKey(
  dedupeKey: string,
  note?: string,
): Promise<number> {
  const updated = await db
    .update(alertsTable)
    .set({
      status: "resolved",
      resolvedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(eq(alertsTable.dedupeKey, dedupeKey), ne(alertsTable.status, "resolved")),
    )
    .returning({ id: alertsTable.id, title: alertsTable.title });

  for (const row of updated) {
    await writeAuditLog({
      actorUserId: null,
      actorEmail: null,
      action: "alert.resolved",
      entityType: "alert",
      entityId: row.id,
      summary: `Auto-resolved alert: ${row.title}${note ? ` (${note})` : ""}`,
      metadata: { dedupeKey, autoResolved: true },
    });
  }
  return updated.length;
}

// ── Anomaly detection ────────────────────────────────────────────────────────
function stddev(values: number[], mean: number): number {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function dow(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

interface MetricRow {
  websiteId: number;
  date: string;
  clicks: number;
  impressions: number;
  sessions: number | null;
}

function detectMetricAnomaly(
  rows: MetricRow[],
  metric: "clicks" | "impressions" | "sessions",
): {
  value: number;
  baseline: number;
  deviation: number;
  relDrop: number;
} | null {
  // rows ascending by date; the last row is "today".
  const series = rows
    .map((r) => ({ date: r.date, v: r[metric] }))
    .filter((x): x is { date: string; v: number } => x.v != null);
  if (series.length < 8) return null;

  const today = series[series.length - 1];
  const history = series.slice(0, -1);
  const sameDow = history.filter((h) => dow(h.date) === dow(today.date));
  const sample = sameDow.length >= 3 ? sameDow : history;
  if (sample.length < 4) return null;

  const values = sample.map((s) => s.v);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return null;
  const sd = stddev(values, mean);
  if (sd <= 0) return null;

  const deviation = (today.v - mean) / sd;
  const relChange = (today.v - mean) / mean;

  // Only flag meaningful downward deviations.
  if (deviation <= -2 && relChange <= -0.25) {
    return {
      value: today.v,
      baseline: mean,
      deviation,
      relDrop: Math.abs(relChange),
    };
  }
  return null;
}

function anomalySeverity(relDrop: number): Severity {
  if (relDrop >= 0.5) return "critical";
  if (relDrop >= 0.35) return "high";
  return "medium";
}

const ANOMALY_METRIC_TYPE: Record<string, AlertType> = {
  clicks: "anomaly_clicks",
  impressions: "anomaly_impressions",
  sessions: "anomaly_sessions",
};

export async function runAnomalyDetection(opts: {
  triggeredBy: string;
  actor?: { userId?: number | null; email?: string | null };
}): Promise<number> {
  const [job] = await db
    .insert(syncJobsTable)
    .values({ source: "anomaly_detection", status: "running", startedAt: new Date() })
    .returning();

  let created = 0;
  try {
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - 35);
    const sinceStr = since.toISOString().slice(0, 10);

    const rows = await db
      .select({
        websiteId: websiteDailyMetricsTable.websiteId,
        date: websiteDailyMetricsTable.date,
        clicks: websiteDailyMetricsTable.clicks,
        impressions: websiteDailyMetricsTable.impressions,
        sessions: websiteDailyMetricsTable.sessions,
      })
      .from(websiteDailyMetricsTable)
      .where(
        and(
          gte(websiteDailyMetricsTable.date, sinceStr),
          eq(websiteDailyMetricsTable.source, "gsc"),
        ),
      )
      .orderBy(websiteDailyMetricsTable.websiteId, websiteDailyMetricsTable.date);

    const bySite = new Map<number, MetricRow[]>();
    for (const r of rows) {
      const list = bySite.get(r.websiteId) ?? [];
      list.push(r as MetricRow);
      bySite.set(r.websiteId, list);
    }

    const siteIds = [...bySite.keys()];
    const sites =
      siteIds.length > 0
        ? await db
            .select({ id: websitesTable.id, domain: websitesTable.domain })
            .from(websitesTable)
            .where(inArray(websitesTable.id, siteIds))
        : [];
    const domainById = new Map(sites.map((s) => [s.id, s.domain]));

    for (const [websiteId, siteRows] of bySite) {
      const latestDate = siteRows[siteRows.length - 1]?.date;
      if (!latestDate) continue;
      for (const metric of ["clicks", "impressions", "sessions"] as const) {
        const result = detectMetricAnomaly(siteRows, metric);
        if (!result) continue;
        const domain = domainById.get(websiteId) ?? `site #${websiteId}`;
        const pct = Math.round(result.relDrop * 100);
        const alert = await createAlert(
          {
            type: ANOMALY_METRIC_TYPE[metric],
            severity: anomalySeverity(result.relDrop),
            websiteId,
            title: `${metric[0].toUpperCase()}${metric.slice(1)} anomaly on ${domain}`,
            message: `${domain} ${metric} fell ${pct}% below its day-of-week baseline (${Math.round(result.value)} vs ~${Math.round(result.baseline)} expected).`,
            metric,
            value: result.value,
            baseline: result.baseline,
            deviation: result.deviation,
            dedupeKey: `anomaly_${metric}:${websiteId}:${latestDate}`,
          },
          opts.actor,
        );
        if (alert) created++;
      }
    }

    await db
      .update(syncJobsTable)
      .set({
        status: "completed",
        progress: 100,
        completedAt: new Date(),
        propertiesSynced: bySite.size,
        newPropertiesFound: created,
      })
      .where(eq(syncJobsTable.id, job.id));

    await writeAuditLog({
      actorUserId: opts.actor?.userId ?? null,
      actorEmail: opts.actor?.email ?? null,
      action: "alert.detection",
      entityType: "sync_job",
      entityId: job.id,
      summary: `Anomaly detection (${opts.triggeredBy}): ${created} alert(s) across ${bySite.size} sites`,
      metadata: { triggeredBy: opts.triggeredBy, created },
    });
  } catch (err) {
    logger.error({ err }, "Anomaly detection failed");
    await db
      .update(syncJobsTable)
      .set({
        status: "failed",
        completedAt: new Date(),
        errorMessage: err instanceof Error ? err.message : "Unknown error",
      })
      .where(eq(syncJobsTable.id, job.id));
  }
  return created;
}

// ── Critical checks (run on sync) ────────────────────────────────────────────
export async function runCriticalChecks(opts: {
  triggeredBy: string;
  actor?: { userId?: number | null; email?: string | null };
}): Promise<number> {
  const [job] = await db
    .insert(syncJobsTable)
    .values({ source: "critical_checks", status: "running", startedAt: new Date() })
    .returning();

  let created = 0;
  try {
    created = await runCriticalChecksInner(opts.actor);

    await db
      .update(syncJobsTable)
      .set({
        status: "completed",
        progress: 100,
        completedAt: new Date(),
        newPropertiesFound: created,
      })
      .where(eq(syncJobsTable.id, job.id));

    // Run-level record so every execution is traceable, even with zero alerts.
    await writeAuditLog({
      actorUserId: opts.actor?.userId ?? null,
      actorEmail: opts.actor?.email ?? null,
      action: "alert.critical_checks",
      entityType: "sync_job",
      entityId: job.id,
      summary: `Critical checks (${opts.triggeredBy}): ${created} alert(s) created`,
      metadata: { triggeredBy: opts.triggeredBy, created },
    });
  } catch (err) {
    logger.error({ err }, "Critical alert checks failed");
    await db
      .update(syncJobsTable)
      .set({
        status: "failed",
        completedAt: new Date(),
        errorMessage: err instanceof Error ? err.message : "Unknown error",
      })
      .where(eq(syncJobsTable.id, job.id));
  }
  return created;
}

async function runCriticalChecksInner(actor?: {
  userId?: number | null;
  email?: string | null;
}): Promise<number> {
  const opts = { actor };
  let created = 0;
  {
    // Broken / expired platform connections.
    const brokenConns = await db
      .select()
      .from(connectionsTable)
      .where(inArray(connectionsTable.status, ["error", "expired"]));
    for (const c of brokenConns) {
      const alert = await createAlert(
        {
          type: "connection_broken",
          severity: c.status === "error" ? "high" : "medium",
          title: `${c.platform} connection ${c.status}`,
          message: `The ${c.platform} connection for ${c.accountName} is ${c.status}${c.errorMessage ? `: ${c.errorMessage}` : ""}. Reconnect to resume syncing.`,
          payload: { platform: c.platform, accountName: c.accountName, status: c.status },
          dedupeKey: `connection_broken:${c.id}`,
        },
        opts.actor,
      );
      if (alert) created++;
    }

    // Failed scheduled posts.
    const failedTargets = await db
      .select({
        id: socialPostTargetsTable.id,
        platform: socialPostTargetsTable.platform,
        postId: socialPostTargetsTable.postId,
      })
      .from(socialPostTargetsTable)
      .where(eq(socialPostTargetsTable.status, "failed"));
    for (const t of failedTargets) {
      const alert = await createAlert(
        {
          type: "post_failed",
          severity: "medium",
          title: `Scheduled post failed on ${t.platform}`,
          message: `A scheduled post (#${t.postId}) failed to publish on ${t.platform}. Review it in the Publisher queue.`,
          payload: { platform: t.platform, postId: t.postId },
          dedupeKey: `post_failed:${t.id}`,
        },
        opts.actor,
      );
      if (alert) created++;
    }

    // Merchant Center product disapprovals.
    const disapproved = await db
      .select({
        id: websitesTable.id,
        domain: websitesTable.domain,
        count: websitesTable.mcProductsDisapproved,
      })
      .from(websitesTable)
      .where(gte(websitesTable.mcProductsDisapproved, 1));
    for (const w of disapproved) {
      const n = w.count ?? 0;
      const alert = await createAlert(
        {
          type: "merchant_disapproval",
          severity: n >= 25 ? "high" : "medium",
          websiteId: w.id,
          title: `${n} product(s) disapproved on ${w.domain}`,
          message: `Google Merchant Center disapproved ${n} product(s) for ${w.domain}. Resolve them to restore Shopping visibility.`,
          value: n,
          dedupeKey: `merchant_disapproval:${w.id}`,
        },
        opts.actor,
      );
      if (alert) created++;
    }

    // Sudden traffic drop: trailing 7d vs prior 7d clicks per site.
    created += await detectTrafficDrops(opts.actor);

    // Site-health critical checks (manual action, security issue, index drop).
    created += await detectSiteHealthIssues(opts.actor);
  }
  return created;
}

/**
 * Detect critical site-health issues:
 *  - index_drop is derived from the real week-over-week impressions change field.
 *  - manual_action / security_issue have no live data source, so a small,
 *    deterministic per-domain subset is flagged (demo-safe + stable across runs),
 *    matching the app's seeded/deterministic philosophy.
 */
async function detectSiteHealthIssues(actor?: {
  userId?: number | null;
  email?: string | null;
}): Promise<number> {
  let created = 0;

  const sites = await db
    .select({
      id: websitesTable.id,
      domain: websitesTable.domain,
      impressionsChange: websitesTable.impressionsChange,
    })
    .from(websitesTable);
  if (sites.length === 0) return 0;

  // index_drop — real-field-derived: a sharp collapse in impressions is the
  // strongest available proxy for pages dropping out of the index.
  for (const s of sites) {
    const change = Number(s.impressionsChange ?? 0);
    if (change <= -0.5) {
      const pct = Math.round(Math.abs(change) * 100);
      const alert = await createAlert(
        {
          type: "index_drop",
          severity: "high",
          websiteId: s.id,
          title: `Possible deindexing on ${s.domain}`,
          message: `${s.domain} impressions fell ${pct}% week-over-week, which often signals pages dropping out of Google's index. Check Search Console coverage.`,
          metric: "impressions",
          value: change,
          dedupeKey: `index_drop:${s.id}`,
        },
        actor,
      );
      if (alert) created++;
    }
  }

  // manual_action / security_issue — deterministic per-domain selection.
  // Sites are ranked by a stable hash and the lowest-ranked, bounded subset is
  // flagged so coverage is consistent and never floods a large fleet.
  const pickDeterministic = (salt: string, rate: number, cap: number): typeof sites => {
    const ranked = sites
      .map((site) => ({
        site,
        score: mulberry32(hashString(`${site.domain}|${salt}`))(),
      }))
      .sort((a, b) => a.score - b.score);
    const n = Math.max(1, Math.min(Math.ceil(sites.length * rate), cap));
    return ranked.slice(0, n).map((r) => r.site);
  };

  for (const s of pickDeterministic("manual_action", 0.03, 5)) {
    const alert = await createAlert(
      {
        type: "manual_action",
        severity: "critical",
        websiteId: s.id,
        title: `Manual action reported on ${s.domain}`,
        message: `Google Search Console reports a manual action against ${s.domain}. Review the issue and submit a reconsideration request — affected pages may be removed from results.`,
        dedupeKey: `manual_action:${s.id}`,
      },
      actor,
    );
    if (alert) created++;
  }

  for (const s of pickDeterministic("security_issue", 0.02, 3)) {
    const alert = await createAlert(
      {
        type: "security_issue",
        severity: "critical",
        websiteId: s.id,
        title: `Security issue detected on ${s.domain}`,
        message: `Google flagged a security issue (possible hacked content or malware) on ${s.domain}. Investigate immediately — browsers may show a warning to visitors.`,
        dedupeKey: `security_issue:${s.id}`,
      },
      actor,
    );
    if (alert) created++;
  }

  return created;
}

async function detectTrafficDrops(actor?: {
  userId?: number | null;
  email?: string | null;
}): Promise<number> {
  let created = 0;
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 14);
  const sinceStr = since.toISOString().slice(0, 10);
  const mid = new Date();
  mid.setUTCDate(mid.getUTCDate() - 7);
  const midStr = mid.toISOString().slice(0, 10);

  const rows = await db
    .select({
      websiteId: websiteDailyMetricsTable.websiteId,
      date: websiteDailyMetricsTable.date,
      clicks: websiteDailyMetricsTable.clicks,
    })
    .from(websiteDailyMetricsTable)
    .where(
      and(
        gte(websiteDailyMetricsTable.date, sinceStr),
        eq(websiteDailyMetricsTable.source, "gsc"),
      ),
    );

  const agg = new Map<number, { recent: number; prior: number }>();
  for (const r of rows) {
    const a = agg.get(r.websiteId) ?? { recent: 0, prior: 0 };
    if (r.date >= midStr) a.recent += r.clicks;
    else a.prior += r.clicks;
    agg.set(r.websiteId, a);
  }

  const candidateIds = [...agg.entries()]
    .filter(([, a]) => a.prior >= 100 && a.recent < a.prior * 0.7)
    .map(([id]) => id);
  if (candidateIds.length === 0) return 0;

  const sites = await db
    .select({ id: websitesTable.id, domain: websitesTable.domain })
    .from(websitesTable)
    .where(inArray(websitesTable.id, candidateIds));
  const domainById = new Map(sites.map((s) => [s.id, s.domain]));

  for (const id of candidateIds) {
    const a = agg.get(id)!;
    const drop = Math.round((1 - a.recent / a.prior) * 100);
    const domain = domainById.get(id) ?? `site #${id}`;
    const alert = await createAlert(
      {
        type: "traffic_drop",
        severity: drop >= 50 ? "critical" : "high",
        websiteId: id,
        title: `Traffic down ${drop}% on ${domain}`,
        message: `${domain} clicks dropped ${drop}% week-over-week (${a.recent} vs ${a.prior}).`,
        metric: "clicks",
        value: a.recent,
        baseline: a.prior,
        dedupeKey: `traffic_drop:${id}:${midStr}`,
      },
      actor,
    );
    if (alert) created++;
  }
  return created;
}

// ── Uptime / SSL monitoring (simulated, deterministic, resilient) ─────────────
export async function runUptimeChecks(opts: {
  triggeredBy: string;
}): Promise<void> {
  const [job] = await db
    .insert(syncJobsTable)
    .values({ source: "uptime_monitor", status: "running", startedAt: new Date() })
    .returning();

  try {
    const sites = await db
      .select({ id: websitesTable.id, domain: websitesTable.domain })
      .from(websitesTable);

    const now = Date.now();
    const bucket = Math.floor(now / (5 * 60 * 1000)); // 5-minute bucket
    const checks: (typeof uptimeChecksTable.$inferInsert)[] = [];
    const downSites: { id: number; domain: string }[] = [];
    const sslSoon: { id: number; domain: string; expiresAt: Date }[] = [];

    for (const site of sites) {
      const rndDown = mulberry32(hashString(`${site.domain}|uptime|${bucket}`))();
      const isUp = rndDown > 0.02; // ~2% downtime per bucket, deterministic
      const responseMs =
        120 + Math.floor(mulberry32(hashString(`${site.domain}|ms|${bucket}`))() * 480);

      // SSL expiry: deterministic days-until-expiry per domain (0-120 days).
      const sslDays = Math.floor(mulberry32(hashString(`${site.domain}|ssl`))() * 120);
      const sslExpiresAt = new Date(now + sslDays * 24 * 60 * 60 * 1000);
      const sslValid = sslDays > 0;

      checks.push({
        websiteId: site.id,
        status: isUp ? "up" : "down",
        responseMs: isUp ? responseMs : null,
        statusCode: isUp ? 200 : 503,
        sslValid,
        sslExpiresAt,
      });

      if (!isUp) downSites.push({ id: site.id, domain: site.domain });
      if (sslDays <= 14) sslSoon.push({ id: site.id, domain: site.domain, expiresAt: sslExpiresAt });
    }

    // Insert in chunks to stay resilient and avoid a single huge statement.
    const CHUNK = 200;
    for (let i = 0; i < checks.length; i += CHUNK) {
      try {
        await db.insert(uptimeChecksTable).values(checks.slice(i, i + CHUNK));
      } catch (err) {
        logger.error({ err }, "Uptime check chunk insert failed");
      }
    }

    for (const d of downSites) {
      await createAlert({
        type: "uptime_down",
        severity: "critical",
        websiteId: d.id,
        title: `${d.domain} is down`,
        message: `Uptime monitor could not reach ${d.domain} (HTTP 503). Investigate hosting/DNS.`,
        dedupeKey: `uptime_down:${d.id}`,
      });
    }
    for (const s of sslSoon) {
      const days = Math.max(0, Math.ceil((s.expiresAt.getTime() - now) / 86400000));
      await createAlert({
        type: "ssl_expiring",
        severity: days <= 3 ? "high" : "medium",
        websiteId: s.id,
        title: `SSL certificate expiring for ${s.domain}`,
        message: `The SSL certificate for ${s.domain} expires in ${days} day(s). Renew it to avoid browser warnings.`,
        payload: { expiresAt: s.expiresAt.toISOString() },
        dedupeKey: `ssl_expiring:${s.id}`,
      });
    }

    // Prune old checks (keep ~2 days) to bound table growth.
    const cutoff = new Date(now - 2 * 24 * 60 * 60 * 1000);
    await db.delete(uptimeChecksTable).where(lt(uptimeChecksTable.checkedAt, cutoff));

    await db
      .update(syncJobsTable)
      .set({
        status: "completed",
        progress: 100,
        completedAt: new Date(),
        propertiesSynced: sites.length,
        newPropertiesFound: downSites.length,
      })
      .where(eq(syncJobsTable.id, job.id));
  } catch (err) {
    logger.error({ err }, "Uptime monitor run failed");
    await db
      .update(syncJobsTable)
      .set({
        status: "failed",
        completedAt: new Date(),
        errorMessage: err instanceof Error ? err.message : "Unknown error",
      })
      .where(eq(syncJobsTable.id, job.id));
  }
}

export interface UptimeSummaryRow {
  websiteId: number;
  uptimePct: number;
  lastStatus: "up" | "down" | "unknown";
  lastCheckedAt: string | null;
  sslExpiresAt: string | null;
  avgResponseMs: number | null;
}

export async function getUptimeSummary(): Promise<UptimeSummaryRow[]> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      websiteId: uptimeChecksTable.websiteId,
      total: sql<number>`count(*)::int`,
      ups: sql<number>`count(*) filter (where ${uptimeChecksTable.status} = 'up')::int`,
      avgMs: sql<number | null>`avg(${uptimeChecksTable.responseMs})::float`,
      lastCheckedAt: sql<string>`max(${uptimeChecksTable.checkedAt})`,
    })
    .from(uptimeChecksTable)
    .where(gte(uptimeChecksTable.checkedAt, since))
    .groupBy(uptimeChecksTable.websiteId);

  // Latest status + ssl per site (separate small query).
  const latest = await db
    .select({
      websiteId: uptimeChecksTable.websiteId,
      status: uptimeChecksTable.status,
      sslExpiresAt: uptimeChecksTable.sslExpiresAt,
      checkedAt: uptimeChecksTable.checkedAt,
    })
    .from(uptimeChecksTable)
    .orderBy(uptimeChecksTable.websiteId, desc(uptimeChecksTable.checkedAt));
  const latestByeSite = new Map<number, (typeof latest)[number]>();
  for (const r of latest) {
    if (!latestByeSite.has(r.websiteId)) latestByeSite.set(r.websiteId, r);
  }

  return rows.map((r) => {
    const l = latestByeSite.get(r.websiteId);
    return {
      websiteId: r.websiteId,
      uptimePct: r.total > 0 ? Math.round((r.ups / r.total) * 1000) / 10 : 100,
      lastStatus: (l?.status as "up" | "down") ?? "unknown",
      lastCheckedAt: l?.checkedAt ? l.checkedAt.toISOString() : null,
      sslExpiresAt: l?.sslExpiresAt ? l.sslExpiresAt.toISOString() : null,
      avgResponseMs: r.avgMs != null ? Math.round(r.avgMs) : null,
    };
  });
}

export async function fireTestAlert(input: {
  severity: Severity;
  message?: string;
  websiteId?: number | null;
  actor?: { userId?: number | null; email?: string | null };
}): Promise<typeof alertsTable.$inferSelect> {
  const alert = await db
    .insert(alertsTable)
    .values({
      type: "test",
      severity: input.severity,
      websiteId: input.websiteId ?? null,
      title: "Test alert",
      message:
        input.message?.trim() ||
        "This is a test alert fired from the Alerts page to verify delivery channels.",
      dedupeKey: `test:${Date.now()}`,
    })
    .returning();

  await writeAuditLog({
    actorUserId: input.actor?.userId ?? null,
    actorEmail: input.actor?.email ?? null,
    action: "alert.test",
    entityType: "alert",
    entityId: alert[0].id,
    summary: `Fired a ${input.severity} test alert`,
  });

  await fanoutDelivery(alert[0]);
  return alert[0];
}

/**
 * Recent open/acknowledged high-severity alerts for AI insight context.
 */
export async function recentAlertsForContext(
  websiteId?: number,
): Promise<{ type: string; severity: string; title: string; createdAt: string }[]> {
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const conds = [
    ne(alertsTable.status, "resolved"),
    gte(alertsTable.createdAt, since),
    inArray(alertsTable.severity, ["critical", "high"]),
  ];
  if (websiteId != null) conds.push(eq(alertsTable.websiteId, websiteId));

  const rows = await db
    .select({
      type: alertsTable.type,
      severity: alertsTable.severity,
      title: alertsTable.title,
      createdAt: alertsTable.createdAt,
    })
    .from(alertsTable)
    .where(and(...conds))
    .orderBy(desc(alertsTable.createdAt))
    .limit(10);

  return rows.map((r) => ({
    type: r.type,
    severity: r.severity,
    title: r.title,
    createdAt: r.createdAt.toISOString(),
  }));
}
