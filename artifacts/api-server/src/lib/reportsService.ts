import {
  db,
  websitesTable,
  aiInsightsTable,
  assetReviewsTable,
  serpRecommendationStepCompletionsTable,
  websiteDailyMetricsTable,
  socialPostsTable,
  postAttributionTable,
  type Website,
} from "@workspace/db";
import { eq } from "drizzle-orm";

// ─── Shared helpers ──────────────────────────────────────────────────────────

export type Granularity = "week" | "month" | "quarter" | "year";

const GRANULARITIES: readonly Granularity[] = [
  "week",
  "month",
  "quarter",
  "year",
];

export function parseGranularity(value: unknown): Granularity {
  return GRANULARITIES.includes(value as Granularity)
    ? (value as Granularity)
    : "month";
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoDate(y: number, monthIndex: number, day: number): string {
  return `${y}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

/** ISO-8601 week number + week-year for a UTC date. */
function isoWeek(d: Date): { year: number; week: number } {
  const date = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      (date.getTime() - firstThursday.getTime()) / 86400000 / 7 -
        ((firstThursday.getUTCDay() + 6) % 7) / 7,
    );
  return { year: date.getUTCFullYear(), week };
}

/** Monday (UTC) of the ISO week containing d, as a YYYY-MM-DD string. */
function mondayOf(d: Date): string {
  const date = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum);
  return isoDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Bucket key + period start date (YYYY-MM-DD) for a date at a granularity. */
function bucketFor(d: Date, g: Granularity): { key: string; start: string } {
  const y = d.getUTCFullYear();
  if (g === "year") return { key: String(y), start: isoDate(y, 0, 1) };
  if (g === "quarter") {
    const q = Math.floor(d.getUTCMonth() / 3) + 1;
    return { key: `${y}-Q${q}`, start: isoDate(y, (q - 1) * 3, 1) };
  }
  if (g === "month") {
    const m = d.getUTCMonth();
    return { key: `${y}-${pad2(m + 1)}`, start: isoDate(y, m, 1) };
  }
  const { year, week } = isoWeek(d);
  return { key: `${year}-W${pad2(week)}`, start: mondayOf(d) };
}

/** Parse a YYYY-MM-DD date string as a UTC Date (midnight). */
function parseDateOnly(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}

async function websiteDomainMap(): Promise<Map<number, string>> {
  const rows = await db
    .select({ id: websitesTable.id, domain: websitesTable.domain })
    .from(websitesTable);
  return new Map(rows.map((r) => [r.id, r.domain]));
}

// ─── Completed Work ──────────────────────────────────────────────────────────

export type CompletedWorkItem = {
  id: string;
  kind: "insight" | "asset_review" | "recommendation_step";
  title: string;
  domain: string | null;
  websiteId: number | null;
  category: string | null;
  priority: string | null;
  reviewedBy: string | null;
  completedAt: string;
};

/**
 * Unified feed of every completed/acknowledged action across the system:
 * AI insights marked "done" + asset "reviewed & fixed" check-offs. Ordered
 * newest-first. Timestamps are immutable, so monthly history never drifts.
 */
export async function getCompletedWork(): Promise<CompletedWorkItem[]> {
  const domains = await websiteDomainMap();

  const doneInsights = await db
    .select()
    .from(aiInsightsTable)
    .where(eq(aiInsightsTable.status, "done"));

  const reviews = await db.select().from(assetReviewsTable);

  const stepCompletions = await db
    .select()
    .from(serpRecommendationStepCompletionsTable);

  const items: CompletedWorkItem[] = [];

  for (const i of doneInsights) {
    const completedAt = (i.doneAt ?? i.createdAt).toISOString();
    items.push({
      id: `insight-${i.id}`,
      kind: "insight",
      title: i.title,
      domain: i.websiteId ? (domains.get(i.websiteId) ?? null) : null,
      websiteId: i.websiteId ?? null,
      category: i.category,
      priority: i.priority,
      reviewedBy: i.reviewedBy ?? null,
      completedAt,
    });
  }

  for (const r of reviews) {
    items.push({
      id: `review-${r.id}`,
      kind: "asset_review",
      title: domains.get(r.websiteId)
        ? `Reviewed & fixed ${domains.get(r.websiteId)}`
        : "Reviewed & fixed asset",
      domain: domains.get(r.websiteId) ?? null,
      websiteId: r.websiteId,
      category: null,
      priority: null,
      reviewedBy: r.reviewedBy ?? null,
      completedAt: r.reviewedAt.toISOString(),
    });
  }

  for (const c of stepCompletions) {
    const verb = c.actionType ? c.actionType.toUpperCase() : "DONE";
    items.push({
      id: `recstep-${c.id}`,
      kind: "recommendation_step",
      title: `${verb}: ${c.keyword} — ${c.stepText}`,
      domain: domains.get(c.websiteId) ?? null,
      websiteId: c.websiteId,
      category: "SEO recommendation",
      priority: null,
      reviewedBy: c.completedBy ?? null,
      completedAt: c.completedAt.toISOString(),
    });
  }

  items.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  return items;
}

// ─── Performance ─────────────────────────────────────────────────────────────

export type PerformanceTotals = {
  websites: number;
  clicks7d: number;
  impressions7d: number;
  sessions7d: number;
  avgCtr: number;
  avgPosition: number;
  avgHealth: number;
  avgAiVisibility: number | null;
  threatsBlocked7d: number;
};

export type StatusBreakdownItem = { status: string; count: number };

export type PerformerItem = {
  websiteId: number;
  domain: string;
  clicks7d: number;
  clicksChange: number;
  healthScore: number;
};

export type NeedsAttentionItem = {
  websiteId: number;
  domain: string;
  reason: string;
  clicks7d: number;
  healthScore: number;
  avgPosition: number;
};

export type PerformanceReport = {
  generatedAt: string;
  totals: PerformanceTotals;
  statusBreakdown: StatusBreakdownItem[];
  topPerformers: PerformerItem[];
  bottomPerformers: PerformerItem[];
  needsAttention: NeedsAttentionItem[];
};

function attentionReason(w: Website): string | null {
  if (w.dataStatus === "error") return "Last sync failed";
  if (num(w.clicksChange) <= -20)
    return `Clicks down ${Math.abs(Math.round(num(w.clicksChange)))}%`;
  if (w.healthScore < 50) return `Low health score (${w.healthScore})`;
  if (num(w.avgPosition7d) > 15)
    return `Weak avg position (${num(w.avgPosition7d).toFixed(1)})`;
  return null;
}

export async function getPerformanceReport(): Promise<PerformanceReport> {
  const websites = await db.select().from(websitesTable);

  const clicks7d = websites.reduce((s, w) => s + w.clicks7d, 0);
  const impressions7d = websites.reduce((s, w) => s + w.impressions7d, 0);
  const sessions7d = websites.reduce((s, w) => s + (w.sessions7d ?? 0), 0);
  const avgCtr = impressions7d > 0 ? (clicks7d / impressions7d) * 100 : 0;
  const avgPosition =
    websites.length > 0
      ? websites.reduce((s, w) => s + num(w.avgPosition7d), 0) / websites.length
      : 0;
  const avgHealth =
    websites.length > 0
      ? websites.reduce((s, w) => s + w.healthScore, 0) / websites.length
      : 0;
  const aiScored = websites.filter((w) => w.aiVisibilityScore != null);
  const avgAiVisibility =
    aiScored.length > 0
      ? aiScored.reduce((s, w) => s + (w.aiVisibilityScore ?? 0), 0) /
        aiScored.length
      : null;
  const threatsBlocked7d = websites.reduce(
    (s, w) => s + (w.cfThreatsBlocked7d ?? 0),
    0,
  );

  const statusCounts = new Map<string, number>();
  for (const w of websites) {
    statusCounts.set(w.dataStatus, (statusCounts.get(w.dataStatus) ?? 0) + 1);
  }
  const statusBreakdown = [...statusCounts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);

  const toPerformer = (w: Website): PerformerItem => ({
    websiteId: w.id,
    domain: w.domain,
    clicks7d: w.clicks7d,
    clicksChange: Math.round(num(w.clicksChange)),
    healthScore: w.healthScore,
  });

  const byClicks = [...websites].sort((a, b) => b.clicks7d - a.clicks7d);
  const topPerformers = byClicks.slice(0, 10).map(toPerformer);
  const bottomPerformers = byClicks
    .slice(-10)
    .reverse()
    .map(toPerformer);

  const needsAttention: NeedsAttentionItem[] = [];
  for (const w of websites) {
    const reason = attentionReason(w);
    if (reason) {
      needsAttention.push({
        websiteId: w.id,
        domain: w.domain,
        reason,
        clicks7d: w.clicks7d,
        healthScore: w.healthScore,
        avgPosition: Math.round(num(w.avgPosition7d) * 10) / 10,
      });
    }
  }
  needsAttention.sort((a, b) => a.healthScore - b.healthScore);

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      websites: websites.length,
      clicks7d,
      impressions7d,
      sessions7d,
      avgCtr: Math.round(avgCtr * 100) / 100,
      avgPosition: Math.round(avgPosition * 10) / 10,
      avgHealth: Math.round(avgHealth),
      avgAiVisibility:
        avgAiVisibility == null ? null : Math.round(avgAiVisibility),
      threatsBlocked7d,
    },
    statusBreakdown,
    topPerformers,
    bottomPerformers,
    needsAttention: needsAttention.slice(0, 20),
  };
}

// ─── Marketing ───────────────────────────────────────────────────────────────

export type MarketingBucket = {
  period: string;
  periodStart: string;
  clicks: number;
  impressions: number;
  sessions: number;
  postsPublished: number;
  attributedSessions: number;
  conversions: number;
  revenue: number;
};

export type MarketingTotals = {
  clicks: number;
  impressions: number;
  sessions: number;
  postsPublished: number;
  attributedSessions: number;
  conversions: number;
  revenue: number;
};

export type MarketingReport = {
  granularity: Granularity;
  generatedAt: string;
  buckets: MarketingBucket[];
  totals: MarketingTotals;
};

function emptyBucket(period: string, periodStart: string): MarketingBucket {
  return {
    period,
    periodStart,
    clicks: 0,
    impressions: 0,
    sessions: 0,
    postsPublished: 0,
    attributedSessions: 0,
    conversions: 0,
    revenue: 0,
  };
}

export async function getMarketingReport(
  granularity: Granularity,
): Promise<MarketingReport> {
  const daily = await db
    .select({
      date: websiteDailyMetricsTable.date,
      clicks: websiteDailyMetricsTable.clicks,
      impressions: websiteDailyMetricsTable.impressions,
      sessions: websiteDailyMetricsTable.sessions,
    })
    .from(websiteDailyMetricsTable);

  const posts = await db
    .select({ publishedAt: socialPostsTable.publishedAt })
    .from(socialPostsTable)
    .where(eq(socialPostsTable.status, "published"));

  const attr = await db
    .select({
      date: postAttributionTable.date,
      sessions: postAttributionTable.sessions,
      conversions: postAttributionTable.conversions,
      revenue: postAttributionTable.revenue,
    })
    .from(postAttributionTable);

  const buckets = new Map<string, MarketingBucket>();
  const ensure = (d: Date): MarketingBucket => {
    const { key, start } = bucketFor(d, granularity);
    let b = buckets.get(key);
    if (!b) {
      b = emptyBucket(key, start);
      buckets.set(key, b);
    }
    return b;
  };

  for (const row of daily) {
    const b = ensure(parseDateOnly(row.date));
    b.clicks += row.clicks;
    b.impressions += row.impressions;
    b.sessions += row.sessions ?? 0;
  }

  for (const p of posts) {
    if (!p.publishedAt) continue;
    ensure(p.publishedAt).postsPublished += 1;
  }

  for (const a of attr) {
    const b = ensure(a.date);
    b.attributedSessions += a.sessions;
    b.conversions += a.conversions;
    b.revenue += num(a.revenue);
  }

  const sorted = [...buckets.values()].sort((a, b) =>
    a.periodStart.localeCompare(b.periodStart),
  );
  for (const b of sorted) b.revenue = Math.round(b.revenue * 100) / 100;

  const totals = sorted.reduce<MarketingTotals>(
    (t, b) => ({
      clicks: t.clicks + b.clicks,
      impressions: t.impressions + b.impressions,
      sessions: t.sessions + b.sessions,
      postsPublished: t.postsPublished + b.postsPublished,
      attributedSessions: t.attributedSessions + b.attributedSessions,
      conversions: t.conversions + b.conversions,
      revenue: t.revenue + b.revenue,
    }),
    {
      clicks: 0,
      impressions: 0,
      sessions: 0,
      postsPublished: 0,
      attributedSessions: 0,
      conversions: 0,
      revenue: 0,
    },
  );
  totals.revenue = Math.round(totals.revenue * 100) / 100;

  return {
    granularity,
    generatedAt: new Date().toISOString(),
    buckets: sorted,
    totals,
  };
}

// ─── Next Month Priorities ───────────────────────────────────────────────────

export type FocusItem = {
  title: string;
  detail: string;
  severity: "high" | "medium" | "low";
  kind: "declining" | "insight" | "unreviewed" | "error" | "opportunity";
  domain: string | null;
};

export type PrioritiesSummary = {
  completedLast30d: number;
  openHighPriorityInsights: number;
  decliningDomains: number;
  needsAttention: number;
};

export type PrioritiesReport = {
  generatedAt: string;
  monthLabel: string;
  narrative: string;
  focusItems: FocusItem[];
  summary: PrioritiesSummary;
};

function nextMonthLabel(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function getPrioritiesReport(): Promise<PrioritiesReport> {
  const now = new Date();
  const websites = await db.select().from(websitesTable);

  const openInsights = await db
    .select()
    .from(aiInsightsTable)
    .where(eq(aiInsightsTable.status, "new"));

  const completed = await getCompletedWork();
  const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
  const completedLast30d = completed.filter(
    (c) => c.completedAt >= cutoff,
  ).length;

  const declining = websites
    .filter((w) => num(w.clicksChange) <= -20)
    .sort((a, b) => num(a.clicksChange) - num(b.clicksChange));
  const errored = websites.filter((w) => w.dataStatus === "error");
  const weakPosition = websites
    .filter((w) => num(w.avgPosition7d) > 15 && w.impressions7d > 100)
    .sort((a, b) => b.impressions7d - a.impressions7d);
  const openHigh = openInsights
    .filter((i) => i.priority === "high")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const needsAttentionCount = new Set(
    [...declining, ...errored, ...weakPosition, ...websites.filter((w) => w.healthScore < 50)].map(
      (w) => w.id,
    ),
  ).size;

  const focusItems: FocusItem[] = [];

  for (const w of errored.slice(0, 3)) {
    focusItems.push({
      title: `Fix sync for ${w.domain}`,
      detail:
        "Last sync failed — reconnect the data source so metrics are accurate.",
      severity: "high",
      kind: "error",
      domain: w.domain,
    });
  }

  for (const w of declining.slice(0, 5)) {
    focusItems.push({
      title: `Recover traffic on ${w.domain}`,
      detail: `Clicks down ${Math.abs(Math.round(num(w.clicksChange)))}% — investigate rankings and content.`,
      severity: "high",
      kind: "declining",
      domain: w.domain,
    });
  }

  for (const i of openHigh.slice(0, 5)) {
    focusItems.push({
      title: i.title,
      detail: i.expectedImpact ?? i.summary,
      severity: "high",
      kind: "insight",
      domain: null,
    });
  }

  for (const w of weakPosition.slice(0, 5)) {
    focusItems.push({
      title: `Improve rankings for ${w.domain}`,
      detail: `Avg position ${num(w.avgPosition7d).toFixed(1)} on ${w.impressions7d.toLocaleString()} impressions — strong upside if pushed onto page one.`,
      severity: "medium",
      kind: "opportunity",
      domain: w.domain,
    });
  }

  const narrativeParts: string[] = [];
  narrativeParts.push(
    `Heading into ${nextMonthLabel(now)}, the team completed ${completedLast30d} action${completedLast30d === 1 ? "" : "s"} in the last 30 days.`,
  );
  if (declining.length > 0) {
    narrativeParts.push(
      `${declining.length} domain${declining.length === 1 ? " is" : "s are"} losing traffic and should be the top priority`,
    );
  }
  if (openHigh.length > 0) {
    narrativeParts.push(
      `${openHigh.length} high-priority AI insight${openHigh.length === 1 ? " remains" : "s remain"} open`,
    );
  }
  if (errored.length > 0) {
    narrativeParts.push(
      `${errored.length} site${errored.length === 1 ? " has" : "s have"} failed syncs to repair`,
    );
  }
  if (weakPosition.length > 0) {
    narrativeParts.push(
      `${weakPosition.length} site${weakPosition.length === 1 ? "" : "s"} sit just off page one with high impressions — the clearest growth opportunity`,
    );
  }
  const narrative =
    narrativeParts.length === 1
      ? `${narrativeParts[0]} No urgent issues detected across the portfolio — focus on compounding what is already working.`
      : `${narrativeParts[0]} Focus areas: ${narrativeParts.slice(1).join("; ")}.`;

  return {
    generatedAt: now.toISOString(),
    monthLabel: nextMonthLabel(now),
    narrative,
    focusItems,
    summary: {
      completedLast30d,
      openHighPriorityInsights: openHigh.length,
      decliningDomains: declining.length,
      needsAttention: needsAttentionCount,
    },
  };
}
