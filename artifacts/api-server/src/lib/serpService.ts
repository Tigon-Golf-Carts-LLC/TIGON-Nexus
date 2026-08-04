import {
  db,
  websitesTable,
  websitePriorityKeywordsTable,
  websiteCompetitorsTable,
  websiteSerpConfigTable,
  websitePagesTable,
  serpRankSnapshotsTable,
  serpFeatureOwnershipTable,
  serpRunsTable,
  syncJobsTable,
  competitorRankedKeywordsTable,
  competitorKeywordDiscoveryRunsTable,
  type Website,
  type PriorityKeyword,
  type Competitor,
  type SerpConfig as SerpConfigRow,
  type CompetitorRankedKeyword,
} from "@workspace/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import { logger } from "./logger";
import { dataForSeoConfigured, fetchSerp, normalizeDomain, fetchRankedKeywords } from "./dataForSeo";

// ── Cost model ───────────────────────────────────────────────────────────────
// One SERP query per keyword per tracking run returns the whole results page
// (our + competitor positions + features), so cost scales with keywords × runs,
// not with the competitor count.
// DataForSEO SERP "google/organic/live/advanced" is billed at $0.0020 per task
// (one task = one keyword). This rate drives pre-run estimates; the actual cost
// returned by the API per response is recorded separately for truthful reports.
export const COST_PER_SERP_QUERY_USD = 0.002;

// ── Competitor keyword discovery cost model ──────────────────────────────────
// DataForSEO Labs "Ranked Keywords" ($0.01/task + $0.0001 per keyword
// returned) discovers a competitor's FULL organic keyword profile, not just
// the keywords the user tracks. Always manual and cost-confirmed — never on a
// schedule — because it's a materially different (per-competitor) spend.
export const RANKED_KEYWORDS_TASK_COST_USD = 0.01;
export const RANKED_KEYWORDS_PER_RESULT_COST_USD = 0.0001;
export const RANKED_KEYWORDS_DEFAULT_LIMIT = 250;

export function estimateRankedKeywordsCost(limit: number): number {
  return RANKED_KEYWORDS_TASK_COST_USD + limit * RANKED_KEYWORDS_PER_RESULT_COST_USD;
}

export type SerpFrequency = "daily" | "weekly" | "monthly";
const MONTHLY_RUNS: Record<SerpFrequency, number> = {
  daily: 30,
  weekly: 52 / 12,
  monthly: 1,
};

const TOP_N = 10; // a keyword counts toward share-of-voice if position <= TOP_N
export const SERP_FEATURES = [
  "ai_overview",
  "featured_snippet",
  "image_pack",
  "shopping",
  "local_pack",
] as const;
type SerpFeature = (typeof SERP_FEATURES)[number];

// ── Deterministic generators (shared shape with scripts/seedPhase8) ──────────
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

export function dayNumber(dateStr: string): number {
  return Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 86400000);
}

/** Deterministic organic position for an entity on a keyword at a given day. */
export function rankForDate(entityDomain: string, keyword: string, day: number): number | null {
  const base = 1 + Math.floor(mulberry32(hashString(`${entityDomain}|${keyword}`))() * 26);
  const wobble = Math.floor(mulberry32(hashString(`${entityDomain}|${keyword}|${day}`))() * 7) - 3;
  const trendDir = mulberry32(hashString(`${entityDomain}|${keyword}|trend`))() < 0.5 ? -1 : 1;
  const trend = Math.round((trendDir * (day % 30)) / 10);
  const pos = base + wobble + trend;
  if (pos < 1) return 1;
  if (pos > 50) return null; // out of the tracked window
  return pos;
}

/** Deterministic SERP-feature owner for a keyword/feature at a given day. */
export function featureOwnerForDate(
  keyword: string,
  feature: SerpFeature,
  entities: string[],
  day: number,
): string | null {
  const rng = mulberry32(hashString(`${keyword}|${feature}|${Math.floor(day / 7)}`));
  if (rng() < 0.25) return null; // feature not present for this query
  const idx = Math.floor(rng() * entities.length);
  return entities[idx] ?? null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

async function getWebsiteByDomain(domain: string): Promise<Website | undefined> {
  return db.query.websitesTable.findFirst({ where: eq(websitesTable.domain, domain) });
}

async function loadSiteEntities(websiteId: number, usDomain: string) {
  const keywords = await db
    .select()
    .from(websitePriorityKeywordsTable)
    .where(eq(websitePriorityKeywordsTable.websiteId, websiteId))
    .orderBy(asc(websitePriorityKeywordsTable.keyword));
  const competitors = await db
    .select()
    .from(websiteCompetitorsTable)
    .where(eq(websiteCompetitorsTable.websiteId, websiteId))
    .orderBy(asc(websiteCompetitorsTable.domain));
  const labelByDomain = new Map<string, string | null>();
  for (const c of competitors) labelByDomain.set(c.domain, c.label ?? null);
  const competitorDomains = competitors.map((c) => c.domain);
  return { keywords, competitors, competitorDomains, labelByDomain, usDomain };
}

const num = (v: number | null): number => (v == null ? 999 : v);

// ── SERP config + cost ───────────────────────────────────────────────────────
export type SerpConfigResponse = {
  websiteId: number;
  frequency: SerpFrequency;
  enabled: boolean;
  lastTrackedAt: string | null;
  sitemapUrl: string | null;
  pagesCrawledAt: string | null;
  pageCount: number;
  keywordCount: number;
  competitorCount: number;
  costPerQueryUsd: number;
  estimatedMonthlyQueries: number;
  estimatedMonthlyCostUsd: number;
};

function computeConfigCost(
  frequency: SerpFrequency,
  keywordCount: number,
): { estimatedMonthlyQueries: number; estimatedMonthlyCostUsd: number } {
  const estimatedMonthlyQueries = Math.round(keywordCount * MONTHLY_RUNS[frequency]);
  const estimatedMonthlyCostUsd = +(estimatedMonthlyQueries * COST_PER_SERP_QUERY_USD).toFixed(2);
  return { estimatedMonthlyQueries, estimatedMonthlyCostUsd };
}

export async function getSerpConfigWithCost(websiteId: number): Promise<SerpConfigResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const config = await db.query.websiteSerpConfigTable.findFirst({
    where: eq(websiteSerpConfigTable.websiteId, websiteId),
  });
  const keywordCount = (
    await db.select().from(websitePriorityKeywordsTable).where(eq(websitePriorityKeywordsTable.websiteId, websiteId))
  ).length;
  const competitorCount = (
    await db.select().from(websiteCompetitorsTable).where(eq(websiteCompetitorsTable.websiteId, websiteId))
  ).length;

  const pageCount = (
    await db.select().from(websitePagesTable).where(eq(websitePagesTable.websiteId, websiteId))
  ).length;

  const frequency = (config?.frequency ?? "weekly") as SerpFrequency;
  const enabled = config?.enabled ?? false;
  // Scheduled cost is zero when scheduling is off — only on-demand scans occur.
  const { estimatedMonthlyQueries, estimatedMonthlyCostUsd } = enabled
    ? computeConfigCost(frequency, keywordCount)
    : { estimatedMonthlyQueries: 0, estimatedMonthlyCostUsd: 0 };

  return {
    websiteId,
    frequency,
    enabled,
    lastTrackedAt: config?.lastTrackedAt ? config.lastTrackedAt.toISOString() : null,
    sitemapUrl: config?.sitemapUrl ?? null,
    pagesCrawledAt: config?.pagesCrawledAt ? config.pagesCrawledAt.toISOString() : null,
    pageCount,
    keywordCount,
    competitorCount,
    costPerQueryUsd: COST_PER_SERP_QUERY_USD,
    estimatedMonthlyQueries,
    estimatedMonthlyCostUsd,
  };
}

// ── Portfolio cost report ────────────────────────────────────────────────────
export type SerpCostReportRow = {
  websiteId: number;
  domain: string;
  frequency: SerpFrequency;
  enabled: boolean;
  keywordCount: number;
  estimatedMonthlyCostUsd: number;
  actualCostUsd: number;
  actualQueries: number;
  lastRunAt: string | null;
};
export type SerpCostRecentRun = {
  websiteId: number | null;
  domain: string | null;
  queries: number;
  costUsd: number;
  triggeredBy: string;
  createdAt: string;
};
export type SerpCostReport = {
  costPerQueryUsd: number;
  totals: {
    estimatedMonthlyCostUsd: number;
    actualCostUsd: number;
    actualQueries: number;
    trackedDomains: number;
    scheduledDomains: number;
  };
  perDomain: SerpCostReportRow[];
  recentRuns: SerpCostRecentRun[];
};

// Cost per domain (estimated monthly from the schedule + actual spend from the
// run ledger) plus portfolio totals. Powers the Reports "Search cost" view.
export async function getSerpCostReport(): Promise<SerpCostReport> {
  const configs = await db.select().from(websiteSerpConfigTable);
  const websites = await db.select().from(websitesTable);
  const domainById = new Map(websites.map((w) => [w.id, w.domain]));

  const kwRows = await db
    .select({
      websiteId: websitePriorityKeywordsTable.websiteId,
      c: sql<number>`count(*)::int`,
    })
    .from(websitePriorityKeywordsTable)
    .groupBy(websitePriorityKeywordsTable.websiteId);
  const kwById = new Map(kwRows.map((r) => [r.websiteId, Number(r.c)]));

  const runRows = await db
    .select({
      websiteId: serpRunsTable.websiteId,
      cost: sql<string>`coalesce(sum(${serpRunsTable.costUsd}), 0)`,
      queries: sql<number>`coalesce(sum(${serpRunsTable.queries}), 0)::int`,
      lastRunAt: sql<string | null>`max(${serpRunsTable.createdAt})`,
    })
    .from(serpRunsTable)
    .groupBy(serpRunsTable.websiteId);
  const runById = new Map(runRows.map((r) => [r.websiteId, r]));

  const ids = new Set<number>();
  for (const c of configs) ids.add(c.websiteId);
  for (const r of runRows) if (r.websiteId != null) ids.add(r.websiteId);

  let totalEst = 0;
  let totalActual = 0;
  let totalQueries = 0;
  let scheduledDomains = 0;
  const perDomain: SerpCostReportRow[] = [];

  for (const id of ids) {
    const config = configs.find((c) => c.websiteId === id);
    const frequency = (config?.frequency ?? "weekly") as SerpFrequency;
    const enabled = config?.enabled ?? false;
    const keywordCount = kwById.get(id) ?? 0;
    const estimatedMonthlyCostUsd = enabled
      ? computeConfigCost(frequency, keywordCount).estimatedMonthlyCostUsd
      : 0;
    const run = runById.get(id);
    const actualCostUsd = run ? +Number(run.cost).toFixed(6) : 0;
    const actualQueries = run ? Number(run.queries) : 0;
    const lastRunAt = run?.lastRunAt ? new Date(run.lastRunAt).toISOString() : null;

    if (enabled) scheduledDomains++;
    totalEst += estimatedMonthlyCostUsd;
    totalActual += actualCostUsd;
    totalQueries += actualQueries;

    perDomain.push({
      websiteId: id,
      domain: domainById.get(id) ?? `#${id}`,
      frequency,
      enabled,
      keywordCount,
      estimatedMonthlyCostUsd,
      actualCostUsd,
      actualQueries,
      lastRunAt,
    });
  }

  perDomain.sort(
    (a, b) =>
      b.actualCostUsd - a.actualCostUsd ||
      b.estimatedMonthlyCostUsd - a.estimatedMonthlyCostUsd ||
      a.domain.localeCompare(b.domain),
  );

  const recent = await db
    .select()
    .from(serpRunsTable)
    .orderBy(desc(serpRunsTable.createdAt))
    .limit(25);
  const recentRuns: SerpCostRecentRun[] = recent.map((r) => ({
    websiteId: r.websiteId,
    domain: r.websiteId != null ? (domainById.get(r.websiteId) ?? null) : null,
    queries: r.queries,
    costUsd: +Number(r.costUsd).toFixed(6),
    triggeredBy: r.triggeredBy,
    createdAt: r.createdAt.toISOString(),
  }));

  return {
    costPerQueryUsd: COST_PER_SERP_QUERY_USD,
    totals: {
      estimatedMonthlyCostUsd: +totalEst.toFixed(2),
      actualCostUsd: +totalActual.toFixed(6),
      actualQueries: totalQueries,
      trackedDomains: perDomain.length,
      scheduledDomains,
    },
    perDomain,
    recentRuns,
  };
}

export async function upsertSerpConfig(
  websiteId: number,
  patch: { frequency?: SerpFrequency; enabled?: boolean; sitemapUrl?: string | null },
  updatedByUserId: number | null,
): Promise<SerpConfigRow> {
  // Normalize an empty/whitespace sitemap URL to null so "clearing" the field works.
  const normalizedSitemapUrl =
    patch.sitemapUrl === undefined
      ? undefined
      : patch.sitemapUrl && patch.sitemapUrl.trim().length > 0
        ? patch.sitemapUrl.trim()
        : null;

  const existing = await db.query.websiteSerpConfigTable.findFirst({
    where: eq(websiteSerpConfigTable.websiteId, websiteId),
  });
  if (existing) {
    const [updated] = await db
      .update(websiteSerpConfigTable)
      .set({
        frequency: patch.frequency ?? existing.frequency,
        enabled: patch.enabled ?? existing.enabled,
        sitemapUrl: normalizedSitemapUrl === undefined ? existing.sitemapUrl : normalizedSitemapUrl,
        updatedByUserId,
        updatedAt: new Date(),
      })
      .where(eq(websiteSerpConfigTable.websiteId, websiteId))
      .returning();
    return updated;
  }
  const [created] = await db
    .insert(websiteSerpConfigTable)
    .values({
      websiteId,
      frequency: patch.frequency ?? "weekly",
      enabled: patch.enabled ?? false,
      sitemapUrl: normalizedSitemapUrl ?? null,
      updatedByUserId,
    })
    .returning();
  return created;
}

// Ensure a config row exists so manual scans / cost estimates have something to
// read. Scheduling defaults to OFF — a site only auto-scans once the user picks
// a cadence. No-op if a row already exists, preserving existing settings.
export async function ensureSerpConfig(
  websiteId: number,
  createdByUserId: number | null,
): Promise<void> {
  const existing = await db.query.websiteSerpConfigTable.findFirst({
    where: eq(websiteSerpConfigTable.websiteId, websiteId),
  });
  if (existing) return;
  await db
    .insert(websiteSerpConfigTable)
    .values({ websiteId, frequency: "weekly", enabled: false, updatedByUserId: createdByUserId })
    .onConflictDoNothing();
}

// ── Share of voice ───────────────────────────────────────────────────────────
export type ShareOfVoiceResponse = {
  websiteId: number;
  domain: string;
  keywordCount: number;
  latestDate: string | null;
  entities: { domain: string; label: string | null; isUs: boolean; sov: number }[];
  trend: { date: string; entries: { domain: string; sov: number }[] }[];
};

export async function getShareOfVoice(websiteId: number): Promise<ShareOfVoiceResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const { keywords, competitorDomains, labelByDomain, usDomain } = await loadSiteEntities(
    websiteId,
    website.domain,
  );
  const trackedEntities = [usDomain, ...competitorDomains];
  const keywordCount = keywords.length;

  const snapshots = await db
    .select()
    .from(serpRankSnapshotsTable)
    .where(eq(serpRankSnapshotsTable.websiteId, websiteId))
    .orderBy(asc(serpRankSnapshotsTable.snapshotDate));

  // date -> entityDomain -> count of keywords in top N
  const byDate = new Map<string, Map<string, number>>();
  for (const s of snapshots) {
    if (!trackedEntities.includes(s.entityDomain)) continue;
    if (s.position == null || s.position > TOP_N) continue;
    const m = byDate.get(s.snapshotDate) ?? new Map<string, number>();
    m.set(s.entityDomain, (m.get(s.entityDomain) ?? 0) + 1);
    byDate.set(s.snapshotDate, m);
  }

  const dates = [...byDate.keys()].sort();
  const pct = (n: number) => (keywordCount > 0 ? +((n / keywordCount) * 100).toFixed(1) : 0);

  const trend = dates.map((date) => {
    const m = byDate.get(date)!;
    return {
      date,
      entries: trackedEntities.map((domain) => ({ domain, sov: pct(m.get(domain) ?? 0) })),
    };
  });

  const latestDate = dates.length ? dates[dates.length - 1] : null;
  const latestCounts = latestDate ? byDate.get(latestDate)! : new Map<string, number>();
  const entities = trackedEntities
    .map((domain) => ({
      domain,
      label: domain === usDomain ? "Us" : labelByDomain.get(domain) ?? null,
      isUs: domain === usDomain,
      sov: pct(latestCounts.get(domain) ?? 0),
    }))
    .sort((a, b) => b.sov - a.sov);

  return { websiteId, domain: website.domain, keywordCount, latestDate, entities, trend };
}

// ── Per-keyword rank detail (raw DataForSEO snapshot: us vs each competitor) ──
export type KeywordRankingsResponse = {
  websiteId: number;
  domain: string;
  latestDate: string | null;
  entities: { domain: string; label: string | null; isUs: boolean }[];
  rows: {
    keywordId: number;
    keyword: string;
    ourPosition: number | null;
    positions: Record<string, number | null>;
    bestCompetitor: { domain: string; label: string | null; position: number } | null;
    gapToBestCompetitor: number | null;
    features: Record<string, string | null>;
  }[];
};

// Latest-snapshot ranking grid for every tracked keyword: our organic position
// alongside each named competitor, the best-ranked competitor, and which SERP
// features are present for that keyword. This is the raw data DataForSEO pulled,
// surfaced per keyword so the team can see exactly where they stand.
export async function getKeywordRankings(
  websiteId: number,
): Promise<KeywordRankingsResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const { keywords, competitorDomains, labelByDomain, usDomain } = await loadSiteEntities(
    websiteId,
    website.domain,
  );

  const entities = [
    { domain: usDomain, label: "Us" as string | null, isUs: true },
    ...competitorDomains.map((domain) => ({
      domain,
      label: labelByDomain.get(domain) ?? null,
      isUs: false,
    })),
  ];

  const snapshots = await db
    .select()
    .from(serpRankSnapshotsTable)
    .where(eq(serpRankSnapshotsTable.websiteId, websiteId))
    .orderBy(asc(serpRankSnapshotsTable.snapshotDate));

  const featureRows = await db
    .select()
    .from(serpFeatureOwnershipTable)
    .where(eq(serpFeatureOwnershipTable.websiteId, websiteId))
    .orderBy(asc(serpFeatureOwnershipTable.snapshotDate));

  const allDates = [
    ...snapshots.map((s) => s.snapshotDate),
    ...featureRows.map((f) => f.snapshotDate),
  ].sort();
  const latestDate = allDates.length ? allDates[allDates.length - 1] : null;

  // keywordId -> entityDomain -> position (latest snapshot only)
  const posByKeyword = new Map<number, Map<string, number | null>>();
  for (const s of snapshots) {
    if (latestDate && s.snapshotDate !== latestDate) continue;
    const m = posByKeyword.get(s.keywordId) ?? new Map<string, number | null>();
    m.set(s.entityDomain, s.position);
    posByKeyword.set(s.keywordId, m);
  }

  // keywordId -> feature -> ownerDomain (latest snapshot only)
  const featByKeyword = new Map<number, Record<string, string | null>>();
  for (const f of featureRows) {
    if (latestDate && f.snapshotDate !== latestDate) continue;
    const rec = featByKeyword.get(f.keywordId) ?? {};
    rec[f.feature] = f.ownerDomain;
    featByKeyword.set(f.keywordId, rec);
  }

  const rows = keywords.map((kw) => {
    const m = posByKeyword.get(kw.id) ?? new Map<string, number | null>();
    const ourPosition = m.get(usDomain) ?? null;
    const positions: Record<string, number | null> = {};
    for (const e of entities) positions[e.domain] = m.get(e.domain) ?? null;

    let bestCompetitor: { domain: string; label: string | null; position: number } | null = null;
    for (const domain of competitorDomains) {
      const pos = m.get(domain);
      if (pos == null) continue;
      if (!bestCompetitor || pos < bestCompetitor.position) {
        bestCompetitor = { domain, label: labelByDomain.get(domain) ?? null, position: pos };
      }
    }
    const gapToBestCompetitor =
      ourPosition != null && bestCompetitor != null
        ? ourPosition - bestCompetitor.position
        : null;

    return {
      keywordId: kw.id,
      keyword: kw.keyword,
      ourPosition,
      positions,
      bestCompetitor,
      gapToBestCompetitor,
      features: featByKeyword.get(kw.id) ?? {},
    };
  });

  return { websiteId, domain: website.domain, latestDate, entities, rows };
}

// ── Competitor movements (position-change attribution) ───────────────────────
export type CompetitorMovementsResponse = {
  websiteId: number;
  domain: string;
  period: "week" | "month";
  fromDate: string | null;
  toDate: string | null;
  /** False when fewer than 2 snapshot dates exist — counts are not meaningful yet. */
  hasHistory: boolean;
  keywordsLost: number;
  movements: {
    keyword: string;
    ourPreviousPosition: number | null;
    ourCurrentPosition: number | null;
    delta: number;
    takenByDomain: string | null;
    takenByLabel: string | null;
    takenByPreviousPosition: number | null;
    takenByCurrentPosition: number | null;
  }[];
  byCompetitor: { domain: string; label: string | null; keywordsTaken: number }[];
  keywordsGained: number;
  gainedMovements: {
    keyword: string;
    ourPreviousPosition: number | null;
    ourCurrentPosition: number | null;
    delta: number;
    overtookDomain: string | null;
    overtookLabel: string | null;
    overtookPreviousPosition: number | null;
    overtookCurrentPosition: number | null;
  }[];
};

export async function getCompetitorMovements(
  websiteId: number,
  period: "week" | "month",
): Promise<CompetitorMovementsResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const { keywords, competitorDomains, labelByDomain, usDomain } = await loadSiteEntities(
    websiteId,
    website.domain,
  );
  const keywordById = new Map(keywords.map((k) => [k.id, k.keyword]));

  const snapshots = await db
    .select()
    .from(serpRankSnapshotsTable)
    .where(eq(serpRankSnapshotsTable.websiteId, websiteId))
    .orderBy(asc(serpRankSnapshotsTable.snapshotDate));

  const dates = [...new Set(snapshots.map((s) => s.snapshotDate))].sort();
  if (dates.length < 2) {
    return {
      websiteId,
      domain: website.domain,
      period,
      fromDate: dates[0] ?? null,
      toDate: dates[dates.length - 1] ?? null,
      hasHistory: false,
      keywordsLost: 0,
      movements: [],
      byCompetitor: [],
      keywordsGained: 0,
      gainedMovements: [],
    };
  }
  const toDate = dates[dates.length - 1];
  const periodDays = period === "week" ? 7 : 28;
  const cutoff = dayNumber(toDate) - periodDays;
  // closest snapshot date at/earlier than the cutoff, else the earliest available
  const fromDate = [...dates].reverse().find((d) => dayNumber(d) <= cutoff) ?? dates[0];

  // (keywordId, entityDomain) -> position, per date
  const posAt = (date: string) => {
    const map = new Map<string, number | null>();
    for (const s of snapshots) {
      if (s.snapshotDate !== date) continue;
      map.set(`${s.keywordId}|${s.entityDomain}`, s.position);
    }
    return map;
  };
  const from = posAt(fromDate);
  const to = posAt(toDate);

  const movements: CompetitorMovementsResponse["movements"] = [];
  for (const kw of keywords) {
    const ourPrev = from.get(`${kw.id}|${usDomain}`) ?? null;
    const ourCurr = to.get(`${kw.id}|${usDomain}`) ?? null;
    const ourWorsened = num(ourCurr) > num(ourPrev);
    if (!ourWorsened) continue;

    // competitor now ranking above us, having improved
    let best: { domain: string; prev: number | null; curr: number } | null = null;
    for (const cd of competitorDomains) {
      const prev = from.get(`${kw.id}|${cd}`) ?? null;
      const curr = to.get(`${kw.id}|${cd}`) ?? null;
      if (curr == null) continue;
      if (curr >= num(ourCurr)) continue; // not above us
      const improved = num(curr) < num(prev);
      if (!improved) continue;
      if (!best || curr < best.curr) best = { domain: cd, prev, curr };
    }
    if (!best) continue;

    movements.push({
      keyword: keywordById.get(kw.id) ?? kw.keyword,
      ourPreviousPosition: ourPrev,
      ourCurrentPosition: ourCurr,
      delta: num(ourCurr) - num(ourPrev),
      takenByDomain: best.domain,
      takenByLabel: labelByDomain.get(best.domain) ?? null,
      takenByPreviousPosition: best.prev,
      takenByCurrentPosition: best.curr,
    });
  }
  movements.sort((a, b) => b.delta - a.delta);

  const counts = new Map<string, number>();
  for (const m of movements) {
    if (m.takenByDomain) counts.set(m.takenByDomain, (counts.get(m.takenByDomain) ?? 0) + 1);
  }
  const byCompetitor = [...counts.entries()]
    .map(([domain, keywordsTaken]) => ({
      domain,
      label: labelByDomain.get(domain) ?? null,
      keywordsTaken,
    }))
    .sort((a, b) => b.keywordsTaken - a.keywordsTaken);

  // ── Gained keywords: our rank number went DOWN (improved) ────────────────
  const gainedMovements: CompetitorMovementsResponse["gainedMovements"] = [];
  for (const kw of keywords) {
    const ourPrev = from.get(`${kw.id}|${usDomain}`) ?? null;
    const ourCurr = to.get(`${kw.id}|${usDomain}`) ?? null;
    const ourImproved = num(ourCurr) < num(ourPrev);
    if (!ourImproved) continue;

    // Find the highest-ranked competitor we overtook (was above us before, now below us)
    let overtook: { domain: string; prev: number | null; curr: number | null } | null = null;
    for (const cd of competitorDomains) {
      const prev = from.get(`${kw.id}|${cd}`) ?? null;
      const curr = to.get(`${kw.id}|${cd}`) ?? null;
      // Competitor was previously ahead of us but we've now closed the gap or passed them
      if (prev == null || ourPrev == null) continue;
      if (num(prev) >= num(ourPrev)) continue; // was not ahead of us before
      if (num(curr ?? 999) <= num(ourCurr ?? 999)) continue; // still ahead of or tied with us
      // This competitor was ahead before and we've passed or matched them
      if (!overtook || num(prev) < num(overtook.prev ?? 999)) {
        overtook = { domain: cd, prev, curr };
      }
    }

    gainedMovements.push({
      keyword: keywordById.get(kw.id) ?? kw.keyword,
      ourPreviousPosition: ourPrev,
      ourCurrentPosition: ourCurr,
      delta: num(ourCurr) - num(ourPrev), // negative = improved
      overtookDomain: overtook?.domain ?? null,
      overtookLabel: overtook ? (labelByDomain.get(overtook.domain) ?? null) : null,
      overtookPreviousPosition: overtook?.prev ?? null,
      overtookCurrentPosition: overtook?.curr ?? null,
    });
  }
  // Sort by largest improvement first (most negative delta first)
  gainedMovements.sort((a, b) => a.delta - b.delta);

  return {
    websiteId,
    domain: website.domain,
    period,
    fromDate,
    toDate,
    hasHistory: true,
    keywordsLost: movements.length,
    movements,
    byCompetitor,
    keywordsGained: gainedMovements.length,
    gainedMovements,
  };
}

// ── SERP feature ownership ───────────────────────────────────────────────────
export type SerpFeatureOwnershipResponse = {
  websiteId: number;
  domain: string;
  latestDate: string | null;
  features: string[];
  rows: { keyword: string; features: Record<string, string | null> }[];
  ownership: {
    us: number;
    other: number;
    byCompetitor: { domain: string; count: number }[];
  };
};

export async function getSerpFeatureOwnership(
  websiteId: number,
): Promise<SerpFeatureOwnershipResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const { keywords, competitorDomains, usDomain } = await loadSiteEntities(websiteId, website.domain);
  const keywordById = new Map(keywords.map((k) => [k.id, k.keyword]));

  const rows = await db
    .select()
    .from(serpFeatureOwnershipTable)
    .where(eq(serpFeatureOwnershipTable.websiteId, websiteId))
    .orderBy(asc(serpFeatureOwnershipTable.snapshotDate));

  const dates = [...new Set(rows.map((r) => r.snapshotDate))].sort();
  const latestDate = dates.length ? dates[dates.length - 1] : null;
  const latest = rows.filter((r) => r.snapshotDate === latestDate);

  // keywordId -> feature -> owner
  const byKeyword = new Map<number, Record<string, string | null>>();
  for (const r of latest) {
    const m = byKeyword.get(r.keywordId) ?? {};
    m[r.feature] = r.ownerDomain ?? null;
    byKeyword.set(r.keywordId, m);
  }

  let us = 0;
  let other = 0;
  const compCounts = new Map<string, number>();
  for (const m of byKeyword.values()) {
    for (const feature of SERP_FEATURES) {
      const owner = m[feature];
      if (!owner) continue;
      if (owner === usDomain) us++;
      else if (competitorDomains.includes(owner))
        compCounts.set(owner, (compCounts.get(owner) ?? 0) + 1);
      else other++;
    }
  }

  const outRows = keywords
    .filter((k) => byKeyword.has(k.id))
    .map((k) => ({
      keyword: keywordById.get(k.id) ?? k.keyword,
      features: byKeyword.get(k.id)!,
    }));

  return {
    websiteId,
    domain: website.domain,
    latestDate,
    features: [...SERP_FEATURES],
    rows: outRows,
    ownership: {
      us,
      other,
      byCompetitor: [...compCounts.entries()]
        .map(([domain, count]) => ({ domain, count }))
        .sort((a, b) => b.count - a.count),
    },
  };
}

// ── AI insight context ───────────────────────────────────────────────────────
export async function buildCompetitorContext(
  websiteId: number,
): Promise<Record<string, unknown> | null> {
  const sov = await getShareOfVoice(websiteId);
  if (!sov || sov.keywordCount === 0) return null;
  const movements = await getCompetitorMovements(websiteId, "week");

  const us = sov.entities.find((e) => e.isUs);
  const topRival = sov.entities.find((e) => !e.isUs);
  return {
    trackedKeywords: sov.keywordCount,
    ourShareOfVoicePct: us?.sov ?? 0,
    leaderboard: sov.entities.map((e) => ({ domain: e.domain, sovPct: e.sov, isUs: e.isUs })),
    topRival: topRival ? { domain: topRival.domain, sovPct: topRival.sov } : null,
    keywordsLostThisWeek: movements?.keywordsLost ?? 0,
    overtakenBy:
      movements?.byCompetitor.map((c) => ({ domain: c.domain, keywordsTaken: c.keywordsTaken })) ??
      [],
    // Full per-keyword breakdown so the AI can reference specific queries by name
    lostKeywordsDetail: (movements?.movements ?? []).slice(0, 50).map((m) => ({
      keyword: m.keyword,
      takenBy: m.takenByDomain,
      ourPreviousRank: m.ourPreviousPosition,
      ourCurrentRank: m.ourCurrentPosition,
      competitorCurrentRank: m.takenByCurrentPosition,
    })),
  };
}

// ── Scheduled / manual tracking run ──────────────────────────────────────────
export type SerpTrackingRunResult = {
  sitesTracked: number;
  snapshotsWritten: number;
  queries: number;
  costUsd: number;
  message: string;
};

// Per-site tracking outcome. `costUsd`/`queries` reflect real DataForSEO spend
// (zero for the simulated path).
type TrackOutcome = { written: number; costUsd: number; queries: number };

function isDue(config: SerpConfigRow): boolean {
  if (!config.enabled) return false;
  if (!config.lastTrackedAt) return true;
  const ageMs = Date.now() - config.lastTrackedAt.getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (config.frequency === "daily") return ageMs >= dayMs;
  if (config.frequency === "monthly") return ageMs >= 30 * dayMs;
  return ageMs >= 7 * dayMs;
}

// Resolve a SERP owner domain to the matching tracked entity's raw domain (so
// aggregation by entityDomain stays consistent), else return the normalized owner.
function resolveOwner(
  ownerNormalized: string | null,
  entities: string[],
): string | null {
  if (!ownerNormalized) return null;
  const match = entities.find((e) => normalizeDomain(e) === ownerNormalized);
  return match ?? ownerNormalized;
}

/** Simulated tracking (deterministic) — used when DataForSEO is not configured. */
async function trackSiteSimulated(
  website: Website,
  keywords: PriorityKeyword[],
  competitors: Competitor[],
  date: string,
): Promise<TrackOutcome> {
  const entities = [website.domain, ...competitors.map((c) => c.domain)];
  const day = dayNumber(date);
  let written = 0;

  for (const kw of keywords) {
    for (const entity of entities) {
      const inserted = await db
        .insert(serpRankSnapshotsTable)
        .values({
          websiteId: website.id,
          keywordId: kw.id,
          snapshotDate: date,
          entityDomain: entity,
          isUs: entity === website.domain,
          position: rankForDate(entity, kw.keyword, day),
        })
        .onConflictDoNothing()
        .returning();
      written += inserted.length;
    }
    for (const feature of SERP_FEATURES) {
      const owner = featureOwnerForDate(kw.keyword, feature, entities, day);
      await db
        .insert(serpFeatureOwnershipTable)
        .values({
          websiteId: website.id,
          keywordId: kw.id,
          snapshotDate: date,
          feature,
          ownerDomain: owner,
          isUs: owner === website.domain,
        })
        .onConflictDoNothing();
    }
  }
  // Simulated runs make no API calls — no real spend.
  return { written, costUsd: 0, queries: 0 };
}

// Live SERP lookups dominate scan wall-clock time. Running them sequentially
// for many keywords blows past the request timeout (the client aborts at ~5min),
// so we fetch with bounded concurrency. DB writes stay sequential afterwards to
// avoid transaction contention.
const SERP_FETCH_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Real tracking via DataForSEO. One live SERP fetch per keyword; derive each
 * tracked entity's organic position and SERP-feature ownership from the result.
 * On a fetch failure for a keyword we SKIP it (write nothing) rather than
 * fabricate — honest gaps over fake data.
 */
async function trackSiteReal(
  website: Website,
  keywords: PriorityKeyword[],
  competitors: Competitor[],
  date: string,
): Promise<TrackOutcome> {
  const usNormalized = normalizeDomain(website.domain);
  const entities = [website.domain, ...competitors.map((c) => c.domain)];
  let written = 0;
  let costUsd = 0;
  let queries = 0;

  // Fetch every keyword's SERP concurrently (bounded), then pair each result
  // back to its keyword for sequential persistence.
  const lookups = await mapWithConcurrency(keywords, SERP_FETCH_CONCURRENCY, async (kw) => ({
    kw,
    serp: await fetchSerp(kw.keyword),
  }));

  for (const { kw, serp } of lookups) {
    if (!serp) continue; // failed lookup — never fabricate (and not billed)
    costUsd += serp.costUsd;
    queries += 1;

    for (const entity of entities) {
      const position = serp.positions.get(normalizeDomain(entity)) ?? null;
      const inserted = await db
        .insert(serpRankSnapshotsTable)
        .values({
          websiteId: website.id,
          keywordId: kw.id,
          snapshotDate: date,
          entityDomain: entity,
          isUs: entity === website.domain,
          position,
        })
        .onConflictDoNothing()
        .returning();
      written += inserted.length;
    }
    for (const feature of SERP_FEATURES) {
      const owner = resolveOwner(serp.features[feature], entities);
      await db
        .insert(serpFeatureOwnershipTable)
        .values({
          websiteId: website.id,
          keywordId: kw.id,
          snapshotDate: date,
          feature,
          ownerDomain: owner,
          isUs: owner != null && normalizeDomain(owner) === usNormalized,
        })
        .onConflictDoNothing();
    }
  }
  return { written, costUsd: +costUsd.toFixed(6), queries };
}

async function trackSite(
  website: Website,
  keywords: PriorityKeyword[],
  competitors: Competitor[],
  date: string,
): Promise<TrackOutcome> {
  return dataForSeoConfigured()
    ? trackSiteReal(website, keywords, competitors, date)
    : trackSiteSimulated(website, keywords, competitors, date);
}

export async function runSerpTracking(opts?: {
  force?: boolean;
  actorUserId?: number | null;
  actorEmail?: string | null;
  triggeredBy?: string;
}): Promise<SerpTrackingRunResult> {
  const force = opts?.force ?? false;
  const configs = await db
    .select()
    .from(websiteSerpConfigTable)
    .where(eq(websiteSerpConfigTable.enabled, true));

  const dueConfigs = force ? configs : configs.filter(isDue);
  const date = todayStr();
  const triggeredBy = opts?.triggeredBy ?? "scheduled";
  let sitesTracked = 0;
  let snapshotsWritten = 0;
  let queries = 0;
  let costUsd = 0;

  for (const config of dueConfigs) {
    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, config.websiteId),
    });
    if (!website) continue;

    const keywords = await db
      .select()
      .from(websitePriorityKeywordsTable)
      .where(eq(websitePriorityKeywordsTable.websiteId, config.websiteId));
    if (keywords.length === 0) continue;

    const competitors = await db
      .select()
      .from(websiteCompetitorsTable)
      .where(eq(websiteCompetitorsTable.websiteId, config.websiteId));

    const outcome = await trackSite(website, keywords, competitors, date);
    snapshotsWritten += outcome.written;
    queries += outcome.queries;
    costUsd += outcome.costUsd;
    await recordSerpRun(config.websiteId, outcome, triggeredBy);
    await db
      .update(websiteSerpConfigTable)
      .set({ lastTrackedAt: new Date() })
      .where(eq(websiteSerpConfigTable.websiteId, config.websiteId));
    sitesTracked++;
  }

  costUsd = +costUsd.toFixed(6);
  const message = `Tracked ${sitesTracked} site(s); wrote ${snapshotsWritten} new rank snapshot(s). Cost: $${costUsd.toFixed(4)}.`;
  await db.insert(syncJobsTable).values({
    source: "serp_tracker",
    status: "completed",
    progress: 100,
    propertiesSynced: sitesTracked,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "serp.tracking_run",
    entityType: "serp",
    entityId: null,
    summary: message,
    metadata: { sitesTracked, snapshotsWritten, queries, costUsd, triggeredBy },
  });
  logger.info({ sitesTracked, snapshotsWritten, queries, costUsd }, "SERP tracking run complete");

  return { sitesTracked, snapshotsWritten, queries, costUsd, message };
}

// Record one executed scan in the run ledger (real spend only — skip rows with
// no queries so the simulated path doesn't pollute the cost report).
async function recordSerpRun(
  websiteId: number,
  outcome: TrackOutcome,
  triggeredBy: string,
): Promise<void> {
  if (outcome.queries === 0) return;
  await db.insert(serpRunsTable).values({
    websiteId,
    queries: outcome.queries,
    costUsd: outcome.costUsd.toFixed(6),
    snapshotsWritten: outcome.written,
    triggeredBy,
  });
}

// On-demand scan of a single website right now, regardless of its schedule or
// enabled state. Powers the per-asset "Scan now" button.
export async function runSerpTrackingForSite(
  websiteId: number,
  opts?: { actorUserId?: number | null; actorEmail?: string | null; triggeredBy?: string },
): Promise<SerpTrackingRunResult> {
  const website = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, websiteId),
  });
  if (!website) {
    return { sitesTracked: 0, snapshotsWritten: 0, queries: 0, costUsd: 0, message: "Website not found." };
  }

  const keywords = await db
    .select()
    .from(websitePriorityKeywordsTable)
    .where(eq(websitePriorityKeywordsTable.websiteId, websiteId));
  if (keywords.length === 0) {
    return {
      sitesTracked: 0,
      snapshotsWritten: 0,
      queries: 0,
      costUsd: 0,
      message: "No priority keywords to scan. Add at least one keyword first.",
    };
  }

  const competitors = await db
    .select()
    .from(websiteCompetitorsTable)
    .where(eq(websiteCompetitorsTable.websiteId, websiteId));

  const triggeredBy = opts?.triggeredBy ?? "manual_site";
  const outcome = await trackSite(website, keywords, competitors, todayStr());
  const { written: snapshotsWritten, queries, costUsd } = outcome;
  await recordSerpRun(websiteId, outcome, triggeredBy);

  // Make sure a config row exists, then stamp the run time.
  await ensureSerpConfig(websiteId, opts?.actorUserId ?? null);
  await db
    .update(websiteSerpConfigTable)
    .set({ lastTrackedAt: new Date() })
    .where(eq(websiteSerpConfigTable.websiteId, websiteId));

  const message = `Scanned ${website.domain}; wrote ${snapshotsWritten} new rank snapshot(s). Cost: $${costUsd.toFixed(4)}.`;
  await db.insert(syncJobsTable).values({
    source: "serp_tracker",
    status: "completed",
    progress: 100,
    propertiesSynced: 1,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "serp.tracking_run",
    entityType: "website",
    entityId: websiteId,
    summary: message,
    metadata: { snapshotsWritten, queries, costUsd, triggeredBy },
  });
  logger.info({ websiteId, snapshotsWritten, queries, costUsd }, "Single-site SERP scan complete");

  return { sitesTracked: 1, snapshotsWritten, queries, costUsd, message };
}

// Used by MCP tools (look up by domain, then reuse the shared aggregators).
export async function getShareOfVoiceByDomain(domain: string): Promise<ShareOfVoiceResponse | null> {
  const website = await getWebsiteByDomain(domain);
  if (!website) return null;
  return getShareOfVoice(website.id);
}

export async function getCompetitorMovementsByDomain(
  domain: string,
  period: "week" | "month",
): Promise<CompetitorMovementsResponse | null> {
  const website = await getWebsiteByDomain(domain);
  if (!website) return null;
  return getCompetitorMovements(website.id, period);
}

// ── Competitor full keyword-profile discovery (DataForSEO Labs) ─────────────
export type RankedKeywordRow = {
  keyword: string;
  position: number | null;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  url: string | null;
  isTracked: boolean;
};

export type CompetitorKeywordProfile = {
  competitorId: number;
  domain: string;
  discoveredAt: string | null;
  keywordCount: number;
  rows: RankedKeywordRow[];
};

function formatRankedKeyword(r: CompetitorRankedKeyword): RankedKeywordRow {
  return {
    keyword: r.keyword,
    position: r.position,
    searchVolume: r.searchVolume,
    cpc: r.cpc != null ? Number(r.cpc) : null,
    competition: r.competition != null ? Number(r.competition) : null,
    url: r.url,
    isTracked: r.isTracked,
  };
}

/** Previously-discovered keyword profile for a competitor, if any (no API call). */
export async function getCompetitorKeywordProfile(
  websiteId: number,
  competitorId: number,
): Promise<CompetitorKeywordProfile | null> {
  const competitor = await db.query.websiteCompetitorsTable.findFirst({
    where: and(
      eq(websiteCompetitorsTable.id, competitorId),
      eq(websiteCompetitorsTable.websiteId, websiteId),
    ),
  });
  if (!competitor) return null;

  const rows = await db
    .select()
    .from(competitorRankedKeywordsTable)
    .where(eq(competitorRankedKeywordsTable.competitorId, competitorId))
    .orderBy(desc(competitorRankedKeywordsTable.searchVolume));

  const discoveredAt = rows[0]?.discoveredAt ?? null;
  return {
    competitorId,
    domain: competitor.domain,
    discoveredAt: discoveredAt ? discoveredAt.toISOString() : null,
    keywordCount: rows.length,
    rows: rows.map(formatRankedKeyword),
  };
}

export class DataForSeoNotConfiguredError extends Error {
  constructor() {
    super("DataForSEO credentials are not configured");
    this.name = "DataForSeoNotConfiguredError";
  }
}

export class DiscoveryFailedError extends Error {
  constructor() {
    super("DataForSEO Labs discovery request failed");
    this.name = "DiscoveryFailedError";
  }
}

/**
 * Run a real, metered DataForSEO Labs "Ranked Keywords" call for a competitor
 * and persist the full result set (upserting on re-run). Always explicit and
 * cost-confirmed by the caller (route layer) — never scheduled.
 */
export async function discoverCompetitorKeywords(
  websiteId: number,
  competitorId: number,
  opts?: { limit?: number; triggeredByUserId?: number | null },
): Promise<CompetitorKeywordProfile> {
  if (!dataForSeoConfigured()) throw new DataForSeoNotConfiguredError();

  const competitor = await db.query.websiteCompetitorsTable.findFirst({
    where: and(
      eq(websiteCompetitorsTable.id, competitorId),
      eq(websiteCompetitorsTable.websiteId, websiteId),
    ),
  });
  if (!competitor) throw new Error("Competitor not found");

  const limit = opts?.limit ?? RANKED_KEYWORDS_DEFAULT_LIMIT;
  const result = await fetchRankedKeywords(competitor.domain, limit);

  // Record the run (and its real billed cost) even on failure-to-parse, as
  // long as we got a task cost back; a hard failure (null) records zero spend.
  if (!result) {
    await db.insert(competitorKeywordDiscoveryRunsTable).values({
      websiteId,
      competitorId,
      keywordsRequested: limit,
      keywordsReturned: 0,
      costUsd: "0",
      triggeredByUserId: opts?.triggeredByUserId ?? null,
    });
    throw new DiscoveryFailedError();
  }

  const trackedKeywords = new Set(
    (
      await db
        .select({ keyword: websitePriorityKeywordsTable.keyword })
        .from(websitePriorityKeywordsTable)
        .where(eq(websitePriorityKeywordsTable.websiteId, websiteId))
    ).map((k) => k.keyword.trim().toLowerCase()),
  );

  await db.insert(competitorKeywordDiscoveryRunsTable).values({
    websiteId,
    competitorId,
    keywordsRequested: limit,
    keywordsReturned: result.keywords.length,
    costUsd: String(result.costUsd),
    triggeredByUserId: opts?.triggeredByUserId ?? null,
  });

  for (const kw of result.keywords) {
    await db
      .insert(competitorRankedKeywordsTable)
      .values({
        websiteId,
        competitorId,
        keyword: kw.keyword,
        position: kw.position,
        searchVolume: kw.searchVolume,
        cpc: kw.cpc != null ? String(kw.cpc) : null,
        competition: kw.competition != null ? String(kw.competition) : null,
        url: kw.url,
        isTracked: trackedKeywords.has(kw.keyword.trim().toLowerCase()),
        discoveredAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          competitorRankedKeywordsTable.competitorId,
          competitorRankedKeywordsTable.keyword,
        ],
        set: {
          position: kw.position,
          searchVolume: kw.searchVolume,
          cpc: kw.cpc != null ? String(kw.cpc) : null,
          competition: kw.competition != null ? String(kw.competition) : null,
          url: kw.url,
          isTracked: trackedKeywords.has(kw.keyword.trim().toLowerCase()),
          discoveredAt: new Date(),
        },
      });
  }

  const profile = await getCompetitorKeywordProfile(websiteId, competitorId);
  if (!profile) throw new Error("Competitor not found after discovery");
  return profile;
}
