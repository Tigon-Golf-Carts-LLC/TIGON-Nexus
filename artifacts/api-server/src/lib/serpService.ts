import {
  db,
  websitesTable,
  websitePriorityKeywordsTable,
  websiteCompetitorsTable,
  websiteSerpConfigTable,
  serpRankSnapshotsTable,
  serpFeatureOwnershipTable,
  syncJobsTable,
  type Website,
  type PriorityKeyword,
  type Competitor,
  type SerpConfig as SerpConfigRow,
} from "@workspace/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import { logger } from "./logger";
import { dataForSeoConfigured, fetchSerp, normalizeDomain } from "./dataForSeo";

// ── Cost model ───────────────────────────────────────────────────────────────
// One SERP query per keyword per tracking run returns the whole results page
// (our + competitor positions + features), so cost scales with keywords × runs,
// not with the competitor count.
export const COST_PER_SERP_QUERY_USD = 0.003;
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
    keywordCount,
    competitorCount,
    costPerQueryUsd: COST_PER_SERP_QUERY_USD,
    estimatedMonthlyQueries,
    estimatedMonthlyCostUsd,
  };
}

export async function upsertSerpConfig(
  websiteId: number,
  patch: { frequency?: SerpFrequency; enabled?: boolean },
  updatedByUserId: number | null,
): Promise<SerpConfigRow> {
  const existing = await db.query.websiteSerpConfigTable.findFirst({
    where: eq(websiteSerpConfigTable.websiteId, websiteId),
  });
  if (existing) {
    const [updated] = await db
      .update(websiteSerpConfigTable)
      .set({
        frequency: patch.frequency ?? existing.frequency,
        enabled: patch.enabled ?? existing.enabled,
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

// ── Competitor movements (position-change attribution) ───────────────────────
export type CompetitorMovementsResponse = {
  websiteId: number;
  domain: string;
  period: "week" | "month";
  fromDate: string | null;
  toDate: string | null;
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
      keywordsLost: 0,
      movements: [],
      byCompetitor: [],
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

  return {
    websiteId,
    domain: website.domain,
    period,
    fromDate,
    toDate,
    keywordsLost: movements.length,
    movements,
    byCompetitor,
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
  };
}

// ── Scheduled / manual tracking run ──────────────────────────────────────────
export type SerpTrackingRunResult = {
  sitesTracked: number;
  snapshotsWritten: number;
  message: string;
};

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
): Promise<number> {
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
  return written;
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
): Promise<number> {
  const usNormalized = normalizeDomain(website.domain);
  const entities = [website.domain, ...competitors.map((c) => c.domain)];
  let written = 0;

  for (const kw of keywords) {
    const serp = await fetchSerp(kw.keyword);
    if (!serp) continue; // failed lookup — never fabricate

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
  return written;
}

async function trackSite(
  website: Website,
  keywords: PriorityKeyword[],
  competitors: Competitor[],
  date: string,
): Promise<number> {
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
  let sitesTracked = 0;
  let snapshotsWritten = 0;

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

    snapshotsWritten += await trackSite(website, keywords, competitors, date);
    await db
      .update(websiteSerpConfigTable)
      .set({ lastTrackedAt: new Date() })
      .where(eq(websiteSerpConfigTable.websiteId, config.websiteId));
    sitesTracked++;
  }

  const message = `Tracked ${sitesTracked} site(s); wrote ${snapshotsWritten} new rank snapshot(s).`;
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
    metadata: { sitesTracked, snapshotsWritten, triggeredBy: opts?.triggeredBy ?? "manual" },
  });
  logger.info({ sitesTracked, snapshotsWritten }, "SERP tracking run complete");

  return { sitesTracked, snapshotsWritten, message };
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
    return { sitesTracked: 0, snapshotsWritten: 0, message: "Website not found." };
  }

  const keywords = await db
    .select()
    .from(websitePriorityKeywordsTable)
    .where(eq(websitePriorityKeywordsTable.websiteId, websiteId));
  if (keywords.length === 0) {
    return {
      sitesTracked: 0,
      snapshotsWritten: 0,
      message: "No priority keywords to scan. Add at least one keyword first.",
    };
  }

  const competitors = await db
    .select()
    .from(websiteCompetitorsTable)
    .where(eq(websiteCompetitorsTable.websiteId, websiteId));

  const snapshotsWritten = await trackSite(website, keywords, competitors, todayStr());

  // Make sure a config row exists, then stamp the run time.
  await ensureSerpConfig(websiteId, opts?.actorUserId ?? null);
  await db
    .update(websiteSerpConfigTable)
    .set({ lastTrackedAt: new Date() })
    .where(eq(websiteSerpConfigTable.websiteId, websiteId));

  const message = `Scanned ${website.domain}; wrote ${snapshotsWritten} new rank snapshot(s).`;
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
    metadata: { snapshotsWritten, triggeredBy: opts?.triggeredBy ?? "manual_site" },
  });
  logger.info({ websiteId, snapshotsWritten }, "Single-site SERP scan complete");

  return { sitesTracked: 1, snapshotsWritten, message };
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
