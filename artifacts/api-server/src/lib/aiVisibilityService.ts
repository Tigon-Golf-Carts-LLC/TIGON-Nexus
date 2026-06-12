import {
  db,
  websitesTable,
  aiCrawlerActivityTable,
  aiRobotsAuditTable,
  serpFeatureOwnershipTable,
  websitePriorityKeywordsTable,
  syncJobsTable,
  type Website,
} from "@workspace/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import { logger } from "./logger";

// ── Deterministic generators (shared shape with scripts/seedPhase84) ─────────
// IMPORTANT: hashString / mulberry32 / dayNumber and every generator below must
// stay byte-identical with scripts/src/seedPhase84.ts so the seed and the live
// checks produce the same numbers. Do not "improve" one without the other.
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

// ── AI bot model ──────────────────────────────────────────────────────────────
export type AiBotKey =
  | "gptbot"
  | "claudebot"
  | "perplexitybot"
  | "google_extended"
  | "bingbot_copilot"
  | "amazonbot"
  | "bytespider"
  | "other";

type AiBotDef = { bot: AiBotKey; label: string; weight: number };

// Share-of-AI-traffic weights (sum ≈ 1). "other" buckets long-tail AI agents.
export const AI_BOTS: AiBotDef[] = [
  { bot: "gptbot", label: "GPTBot (OpenAI)", weight: 0.3 },
  { bot: "claudebot", label: "ClaudeBot (Anthropic)", weight: 0.18 },
  { bot: "google_extended", label: "Google-Extended", weight: 0.16 },
  { bot: "perplexitybot", label: "PerplexityBot", weight: 0.14 },
  { bot: "bingbot_copilot", label: "Bingbot (Copilot)", weight: 0.1 },
  { bot: "amazonbot", label: "Amazonbot", weight: 0.05 },
  { bot: "bytespider", label: "Bytespider (TikTok)", weight: 0.04 },
  { bot: "other", label: "Other AI agents", weight: 0.03 },
];

// Named bots that count toward robots.txt rules and crawler coverage scoring.
const NAMED_BOTS = AI_BOTS.filter((b) => b.bot !== "other");
const LABEL_BY_BOT = new Map<string, string>(AI_BOTS.map((b) => [b.bot, b.label]));

// Number of sites in the AI-visibility tracking cohort (mirror seed).
const TRACKED_SITE_COUNT = 12;
// AI bots' share of all Cloudflare "bot" traffic (rough industry proxy).
const AI_SHARE_OF_BOTS = 0.35;

// Representative dealership pages AI crawlers fetch most.
const AI_PAGE_PATHS = [
  "/",
  "/products",
  "/inventory",
  "/golf-carts/electric",
  "/golf-carts/gas",
  "/financing",
  "/locations",
  "/about",
  "/faq",
  "/reviews",
  "/service",
  "/blog",
  "/accessories",
  "/warranty",
];

/**
 * Per-day AI-crawler request budget for a site, derived from its Cloudflare
 * traffic (weekly requests × bot share × AI share). A site with no Cloudflare
 * data has a budget of 0 — i.e. it is invisible to AI crawlers.
 */
export function aiDailyBudget(website: Website): number {
  if (website.cfRequests7d == null) return 0;
  const dailyRequests = website.cfRequests7d / 7;
  const botPct = website.cfBotPercent != null ? Number(website.cfBotPercent) / 100 : 0.3;
  return Math.max(0, dailyRequests * botPct * AI_SHARE_OF_BOTS);
}

export type BotActivity = { requests: number; pagesCrawled: number };

/** Deterministic per-bot crawler activity for a site on a given day. */
export function crawlerActivityForBot(
  domain: string,
  bot: AiBotKey,
  weight: number,
  dailyBudget: number,
  day: number,
): BotActivity {
  if (dailyBudget <= 0) return { requests: 0, pagesCrawled: 0 };
  const rng = mulberry32(hashString(`${domain}|${bot}|${day}`));
  const present = rng() > 0.15; // a bot occasionally skips a day
  const wobble = 0.6 + rng() * 0.8; // 0.6 .. 1.4
  const requests = present ? Math.round(dailyBudget * weight * wobble) : 0;
  const pagesCrawled = Math.round(requests * (0.4 + rng() * 0.4));
  return { requests, pagesCrawled };
}

export type RobotsFinding = {
  fileType: "robots_txt" | "llms_txt";
  bot: string | null;
  status: "ok" | "warning" | "blocked" | "missing";
  severity: "critical" | "high" | "medium" | "low";
  detail: string;
};

/** Deterministic robots.txt / llms.txt audit snapshot for a site. */
export function robotsAuditForSite(domain: string, day: number): RobotsFinding[] {
  const weekBucket = Math.floor(day / 7);
  const findings: RobotsFinding[] = [];

  let anyBlocked = false;
  for (const { bot, label } of NAMED_BOTS) {
    const rng = mulberry32(hashString(`${domain}|robots|${bot}|${weekBucket}`));
    if (rng() < 0.12) {
      anyBlocked = true;
      const severity =
        bot === "gptbot" ||
        bot === "claudebot" ||
        bot === "google_extended" ||
        bot === "perplexitybot"
          ? "high"
          : "medium";
      findings.push({
        fileType: "robots_txt",
        bot,
        status: "blocked",
        severity,
        detail: `robots.txt contains a Disallow rule blocking ${label} — this AI assistant cannot crawl your content.`,
      });
    }
  }
  if (!anyBlocked) {
    findings.push({
      fileType: "robots_txt",
      bot: null,
      status: "ok",
      severity: "low",
      detail: "robots.txt allows all major AI crawlers.",
    });
  }

  const r = mulberry32(hashString(`${domain}|llms|${weekBucket}`))();
  if (r < 0.7) {
    findings.push({
      fileType: "llms_txt",
      bot: null,
      status: "missing",
      severity: "medium",
      detail: "No llms.txt found — add one to guide AI assistants to your most important pages.",
    });
  } else if (r < 0.85) {
    findings.push({
      fileType: "llms_txt",
      bot: null,
      status: "warning",
      severity: "low",
      detail:
        "llms.txt exists but is missing recommended sections (e.g. product or contact links).",
    });
  } else {
    findings.push({
      fileType: "llms_txt",
      bot: null,
      status: "ok",
      severity: "low",
      detail: "llms.txt is present and well-formed.",
    });
  }

  return findings;
}

export type TopAiPage = { pageUrl: string; estRequests: number };

/** Deterministic "top AI-read pages" for a site (computed on read, not stored). */
export function topAiPagesForSite(domain: string, totalRequests7d: number, day: number): TopAiPage[] {
  if (totalRequests7d <= 0) return [];
  const weekBucket = Math.floor(day / 7);
  const weighted = AI_PAGE_PATHS.map((path) => {
    const w = mulberry32(hashString(`${domain}|aipage|${path}|${weekBucket}`))();
    return { path, w: w * w }; // square to skew traffic toward a few pages
  });
  const sum = weighted.reduce((s, x) => s + x.w, 0) || 1;
  return weighted
    .map(({ path, w }) => ({
      pageUrl: `https://${domain}${path}`,
      estRequests: Math.round((w / sum) * totalRequests7d),
    }))
    .filter((p) => p.estRequests > 0)
    .sort((a, b) => b.estRequests - a.estRequests || a.pageUrl.localeCompare(b.pageUrl))
    .slice(0, 8);
}

const SEVERITY_PENALTY_BLOCK = 15;
const LLMS_MISSING_PENALTY = 10;

/** Blend the three sub-signals into a 0-100 AI Visibility Score. */
export function computeAiVisibilityScore(opts: {
  activeBots: number;
  citationRatePct: number;
  blockedBots: number;
  llmsMissing: boolean;
}): number {
  const crawlerScore = (opts.activeBots / NAMED_BOTS.length) * 100;
  const citationScore = opts.citationRatePct;
  const robotsScore = Math.max(
    0,
    100 - opts.blockedBots * SEVERITY_PENALTY_BLOCK - (opts.llmsMissing ? LLMS_MISSING_PENALTY : 0),
  );
  const blended = 0.45 * crawlerScore + 0.35 * citationScore + 0.2 * robotsScore;
  return Math.max(0, Math.min(100, Math.round(blended)));
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

async function getWebsiteByDomain(domain: string): Promise<Website | undefined> {
  return db.query.websitesTable.findFirst({ where: eq(websitesTable.domain, domain) });
}

async function trackedSites(): Promise<Website[]> {
  return db
    .select()
    .from(websitesTable)
    .orderBy(desc(websitesTable.clicks7d), asc(websitesTable.id))
    .limit(TRACKED_SITE_COUNT);
}

type CitationSummary = {
  latestDate: string | null;
  citedCount: number;
  totalKeywords: number;
  citationRatePct: number;
};

/**
 * AI Overview citation presence for a site, reusing the Module 8.1 SERP
 * feature-ownership table (feature "ai_overview"). "cited" means the AI
 * Overview for that keyword names our domain (isUs).
 */
async function getCitationSummary(websiteId: number): Promise<CitationSummary> {
  const rows = await db
    .select()
    .from(serpFeatureOwnershipTable)
    .where(
      and(
        eq(serpFeatureOwnershipTable.websiteId, websiteId),
        eq(serpFeatureOwnershipTable.feature, "ai_overview"),
      ),
    )
    .orderBy(asc(serpFeatureOwnershipTable.snapshotDate));
  const dates = [...new Set(rows.map((r) => r.snapshotDate))].sort();
  const latestDate = dates.length ? dates[dates.length - 1] : null;
  const latest = rows.filter((r) => r.snapshotDate === latestDate && r.ownerDomain != null);
  const totalKeywords = latest.length;
  const citedCount = latest.filter((r) => r.isUs).length;
  const citationRatePct = totalKeywords ? Math.round((citedCount / totalKeywords) * 100) : 0;
  return { latestDate, citedCount, totalKeywords, citationRatePct };
}

// ── Scoring (shared shape with seed) ─────────────────────────────────────────
async function computeScoreForSite(website: Website, latestDay: number): Promise<number> {
  const budget = aiDailyBudget(website);
  let activeBots = 0;
  for (const b of NAMED_BOTS) {
    let req7 = 0;
    for (let d = latestDay - 6; d <= latestDay; d++) {
      req7 += crawlerActivityForBot(website.domain, b.bot, b.weight, budget, d).requests;
    }
    if (req7 > 0) activeBots++;
  }
  const { citationRatePct } = await getCitationSummary(website.id);
  const audit = robotsAuditForSite(website.domain, latestDay);
  const blockedBots = audit.filter(
    (f) => f.fileType === "robots_txt" && f.status === "blocked",
  ).length;
  const llmsMissing = audit.some((f) => f.fileType === "llms_txt" && f.status === "missing");
  return computeAiVisibilityScore({ activeBots, citationRatePct, blockedBots, llmsMissing });
}

// ── Detail read aggregation ──────────────────────────────────────────────────
export type AiBotActivityRow = {
  bot: string;
  label: string;
  requests7d: number;
  pagesCrawled7d: number;
  sharePct: number;
};

export type AiVisibilityDetailResponse = {
  websiteId: number;
  domain: string;
  aiVisibilityScore: number | null;
  lastScoredAt: string | null;
  invisible: boolean;
  totalRequests7d: number;
  activeBots: number;
  byBot: AiBotActivityRow[];
  trend: { date: string; requests: number }[];
  topPages: TopAiPage[];
  citations: {
    latestDate: string | null;
    citedCount: number;
    totalKeywords: number;
    citationRatePct: number;
    keywords: { keyword: string; cited: boolean; ownerDomain: string | null }[];
    trend: { date: string; citationRatePct: number }[];
  };
  robotsAudit: RobotsFinding[];
  classicVsAi: { clicks7d: number; impressions7d: number; aiRequests7d: number };
};

const SEVERITY_ORDER: Record<RobotsFinding["severity"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export async function getAiVisibility(
  websiteId: number,
): Promise<AiVisibilityDetailResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const activity = await db
    .select()
    .from(aiCrawlerActivityTable)
    .where(eq(aiCrawlerActivityTable.websiteId, websiteId))
    .orderBy(asc(aiCrawlerActivityTable.sampleDate));

  const dates = [...new Set(activity.map((a) => a.sampleDate))].sort();
  const latestDate = dates.length ? dates[dates.length - 1] : null;
  const latestDay = latestDate ? dayNumber(latestDate) : dayNumber(todayStr());
  const windowStart = latestDay - 6;
  const inWindow = activity.filter((a) => dayNumber(a.sampleDate) >= windowStart);

  const reqByBot = new Map<string, { requests: number; pages: number }>();
  for (const a of inWindow) {
    const cur = reqByBot.get(a.bot) ?? { requests: 0, pages: 0 };
    cur.requests += a.requests;
    cur.pages += a.pagesCrawled;
    reqByBot.set(a.bot, cur);
  }
  const totalRequests7d = [...reqByBot.values()].reduce((s, v) => s + v.requests, 0);
  const byBot: AiBotActivityRow[] = AI_BOTS.map((b) => {
    const v = reqByBot.get(b.bot) ?? { requests: 0, pages: 0 };
    return {
      bot: b.bot,
      label: b.label,
      requests7d: v.requests,
      pagesCrawled7d: v.pages,
      sharePct: totalRequests7d ? Math.round((v.requests / totalRequests7d) * 100) : 0,
    };
  }).filter((b) => b.requests7d > 0);
  const activeBots = NAMED_BOTS.filter(
    (b) => (reqByBot.get(b.bot)?.requests ?? 0) > 0,
  ).length;

  // Trend: total daily AI requests across all bots.
  const trendMap = new Map<string, number>();
  for (const a of activity) trendMap.set(a.sampleDate, (trendMap.get(a.sampleDate) ?? 0) + a.requests);
  const trend = dates.map((date) => ({ date, requests: trendMap.get(date) ?? 0 }));

  // AI Overview citations (reuse SERP feature ownership).
  const citationRows = await db
    .select()
    .from(serpFeatureOwnershipTable)
    .where(
      and(
        eq(serpFeatureOwnershipTable.websiteId, websiteId),
        eq(serpFeatureOwnershipTable.feature, "ai_overview"),
      ),
    )
    .orderBy(asc(serpFeatureOwnershipTable.snapshotDate));
  const keywords = await db
    .select()
    .from(websitePriorityKeywordsTable)
    .where(eq(websitePriorityKeywordsTable.websiteId, websiteId));
  const kwById = new Map(keywords.map((k) => [k.id, k.keyword]));
  const cDates = [...new Set(citationRows.map((r) => r.snapshotDate))].sort();
  const cLatest = cDates.length ? cDates[cDates.length - 1] : null;
  const citationTrend = cDates.map((date) => {
    const day = citationRows.filter((r) => r.snapshotDate === date && r.ownerDomain != null);
    const cited = day.filter((r) => r.isUs).length;
    return { date, citationRatePct: day.length ? Math.round((cited / day.length) * 100) : 0 };
  });
  const latestCitations = citationRows.filter(
    (r) => r.snapshotDate === cLatest && r.ownerDomain != null,
  );
  const citedCount = latestCitations.filter((r) => r.isUs).length;
  const totalCitationKeywords = latestCitations.length;
  const citationKeywords = latestCitations
    .map((r) => ({
      keyword: kwById.get(r.keywordId) ?? "—",
      cited: r.isUs,
      ownerDomain: r.ownerDomain ?? null,
    }))
    .sort((a, b) => Number(b.cited) - Number(a.cited) || a.keyword.localeCompare(b.keyword));

  // Robots / llms audit — latest snapshot.
  const auditRows = await db
    .select()
    .from(aiRobotsAuditTable)
    .where(eq(aiRobotsAuditTable.websiteId, websiteId))
    .orderBy(asc(aiRobotsAuditTable.auditDate));
  const auditDates = [...new Set(auditRows.map((r) => r.auditDate))].sort();
  const latestAuditDate = auditDates.length ? auditDates[auditDates.length - 1] : null;
  const robotsAudit: RobotsFinding[] = auditRows
    .filter((r) => r.auditDate === latestAuditDate)
    .map((r) => ({
      fileType: r.fileType as RobotsFinding["fileType"],
      bot: r.bot,
      status: r.status as RobotsFinding["status"],
      severity: r.severity as RobotsFinding["severity"],
      detail: r.detail,
    }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        a.fileType.localeCompare(b.fileType),
    );

  const invisible = totalRequests7d === 0;

  return {
    websiteId,
    domain: website.domain,
    aiVisibilityScore: website.aiVisibilityScore,
    lastScoredAt: website.aiVisibilityScoredAt
      ? website.aiVisibilityScoredAt.toISOString()
      : null,
    invisible,
    totalRequests7d,
    activeBots,
    byBot,
    trend,
    topPages: topAiPagesForSite(website.domain, totalRequests7d, latestDay),
    citations: {
      latestDate: cLatest,
      citedCount,
      totalKeywords: totalCitationKeywords,
      citationRatePct: totalCitationKeywords
        ? Math.round((citedCount / totalCitationKeywords) * 100)
        : 0,
      keywords: citationKeywords,
      trend: citationTrend,
    },
    robotsAudit,
    classicVsAi: {
      clicks7d: website.clicks7d,
      impressions7d: website.impressions7d,
      aiRequests7d: totalRequests7d,
    },
  };
}

// ── Portfolio read aggregation ───────────────────────────────────────────────
export type AiVisibilityPortfolioResponse = {
  trackedSites: number;
  invisibleCount: number;
  avgScore: number;
  totalRequests7d: number;
  byBot: { bot: string; label: string; requests: number }[];
  sites: {
    websiteId: number;
    domain: string;
    aiVisibilityScore: number | null;
    totalRequests7d: number;
    activeBots: number;
    citationRatePct: number;
    invisible: boolean;
    clicks7d: number;
  }[];
};

export async function getPortfolioAiVisibility(): Promise<AiVisibilityPortfolioResponse> {
  const sites = await trackedSites();
  const ids = sites.map((s) => s.id);

  const activity = ids.length
    ? await db
        .select()
        .from(aiCrawlerActivityTable)
        .where(inArray(aiCrawlerActivityTable.websiteId, ids))
    : [];
  const citationRows = ids.length
    ? await db
        .select()
        .from(serpFeatureOwnershipTable)
        .where(
          and(
            inArray(serpFeatureOwnershipTable.websiteId, ids),
            eq(serpFeatureOwnershipTable.feature, "ai_overview"),
          ),
        )
    : [];

  // Group activity by site.
  const bySite = new Map<number, typeof activity>();
  for (const a of activity) {
    const arr = bySite.get(a.websiteId) ?? [];
    arr.push(a);
    bySite.set(a.websiteId, arr);
  }
  // Group citations by site.
  const citeBySite = new Map<number, typeof citationRows>();
  for (const r of citationRows) {
    const arr = citeBySite.get(r.websiteId) ?? [];
    arr.push(r);
    citeBySite.set(r.websiteId, arr);
  }

  const botTotals = new Map<string, number>();
  let portfolioRequests = 0;
  let invisibleCount = 0;
  const scoreVals: number[] = [];

  const siteSummaries = sites.map((site) => {
    const rows = bySite.get(site.id) ?? [];
    const dates = [...new Set(rows.map((r) => r.sampleDate))].sort();
    const latestDate = dates.length ? dates[dates.length - 1] : null;
    const latestDay = latestDate ? dayNumber(latestDate) : 0;
    const windowStart = latestDay - 6;
    const inWindow = latestDate ? rows.filter((r) => dayNumber(r.sampleDate) >= windowStart) : [];

    let total = 0;
    const seenBots = new Set<string>();
    for (const r of inWindow) {
      total += r.requests;
      if (r.requests > 0) seenBots.add(r.bot);
      botTotals.set(r.bot, (botTotals.get(r.bot) ?? 0) + r.requests);
    }
    portfolioRequests += total;
    const activeBots = NAMED_BOTS.filter((b) => seenBots.has(b.bot)).length;
    const invisible = total === 0;
    if (invisible) invisibleCount++;
    if (site.aiVisibilityScore != null) scoreVals.push(site.aiVisibilityScore);

    // Latest-date citation rate for this site.
    const cRows = citeBySite.get(site.id) ?? [];
    const cDates = [...new Set(cRows.map((r) => r.snapshotDate))].sort();
    const cLatest = cDates.length ? cDates[cDates.length - 1] : null;
    const cLatestRows = cRows.filter((r) => r.snapshotDate === cLatest && r.ownerDomain != null);
    const citationRatePct = cLatestRows.length
      ? Math.round((cLatestRows.filter((r) => r.isUs).length / cLatestRows.length) * 100)
      : 0;

    return {
      websiteId: site.id,
      domain: site.domain,
      aiVisibilityScore: site.aiVisibilityScore,
      totalRequests7d: total,
      activeBots,
      citationRatePct,
      invisible,
      clicks7d: site.clicks7d,
    };
  });

  siteSummaries.sort(
    (a, b) =>
      (b.aiVisibilityScore ?? -1) - (a.aiVisibilityScore ?? -1) ||
      b.totalRequests7d - a.totalRequests7d,
  );

  const byBot = AI_BOTS.map((b) => ({
    bot: b.bot,
    label: b.label,
    requests: botTotals.get(b.bot) ?? 0,
  })).filter((b) => b.requests > 0);

  const avgScore = scoreVals.length
    ? Math.round(scoreVals.reduce((s, v) => s + v, 0) / scoreVals.length)
    : 0;

  return {
    trackedSites: sites.length,
    invisibleCount,
    avgScore,
    totalRequests7d: portfolioRequests,
    byBot,
    sites: siteSummaries,
  };
}

// ── Checks run (manual / scheduled) ──────────────────────────────────────────
export type AiVisibilityRunResult = { sitesChecked: number; message: string };

/**
 * Append today's crawler-activity row per bot, refresh the robots/llms audit
 * snapshot, recompute and persist the AI Visibility Score for each tracked
 * site. History is populated by the seed; this run keeps the latest day fresh.
 */
export async function runAiVisibilityChecks(opts?: {
  actorUserId?: number | null;
  actorEmail?: string | null;
  triggeredBy?: string;
}): Promise<AiVisibilityRunResult> {
  const sites = await trackedSites();
  const date = todayStr();
  const day = dayNumber(date);
  let sitesChecked = 0;

  for (const site of sites) {
    const budget = aiDailyBudget(site);
    for (const b of AI_BOTS) {
      const act = crawlerActivityForBot(site.domain, b.bot, b.weight, budget, day);
      await db
        .insert(aiCrawlerActivityTable)
        .values({
          websiteId: site.id,
          sampleDate: date,
          bot: b.bot,
          requests: act.requests,
          pagesCrawled: act.pagesCrawled,
        })
        .onConflictDoNothing();
    }

    // Robots/llms audit is a current snapshot — prune prior, write fresh.
    await db.delete(aiRobotsAuditTable).where(eq(aiRobotsAuditTable.websiteId, site.id));
    for (const f of robotsAuditForSite(site.domain, day)) {
      await db.insert(aiRobotsAuditTable).values({
        websiteId: site.id,
        auditDate: date,
        fileType: f.fileType,
        bot: f.bot as AiBotKey | null,
        status: f.status,
        severity: f.severity,
        detail: f.detail,
      });
    }

    const score = await computeScoreForSite(site, day);
    await db
      .update(websitesTable)
      .set({ aiVisibilityScore: score, aiVisibilityScoredAt: new Date() })
      .where(eq(websitesTable.id, site.id));
    sitesChecked++;
  }

  const message = `Ran AI-visibility checks across ${sitesChecked} tracked site(s).`;
  await db.insert(syncJobsTable).values({
    source: "ai_visibility",
    status: "completed",
    progress: 100,
    propertiesSynced: sitesChecked,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "ai_visibility.run_checks",
    entityType: "ai_visibility",
    entityId: null,
    summary: message,
    metadata: { sitesChecked, triggeredBy: opts?.triggeredBy ?? "manual" },
  });
  logger.info({ sitesChecked }, "AI visibility checks complete");

  return { sitesChecked, message };
}

// ── AI insight context ───────────────────────────────────────────────────────
export async function buildAiVisibilityContext(
  websiteId: number,
): Promise<Record<string, unknown> | null> {
  const detail = await getAiVisibility(websiteId);
  if (!detail) return null;
  // Only surface to the model when there is something to say.
  if (detail.totalRequests7d === 0 && detail.aiVisibilityScore == null) return null;

  const blockedBots = detail.robotsAudit
    .filter((f) => f.fileType === "robots_txt" && f.status === "blocked")
    .map((f) => f.bot)
    .filter((b): b is string => b != null);
  const llmsStatus =
    detail.robotsAudit.find((f) => f.fileType === "llms_txt")?.status ?? "missing";

  return {
    aiVisibilityScore: detail.aiVisibilityScore,
    invisibleToAi: detail.invisible,
    aiRequests7d: detail.totalRequests7d,
    activeAiBots: detail.activeBots,
    topAiBots: detail.byBot.slice(0, 3).map((b) => ({ bot: b.label, requests7d: b.requests7d })),
    aiOverviewCitationRatePct: detail.citations.citationRatePct,
    aiOverviewCitedKeywords: detail.citations.citedCount,
    blockedAiBots: blockedBots,
    llmsTxtStatus: llmsStatus,
    classicClicks7dVsAiRequests7d: {
      clicks7d: detail.classicVsAi.clicks7d,
      aiRequests7d: detail.classicVsAi.aiRequests7d,
    },
  };
}

// ── MCP / domain lookup ──────────────────────────────────────────────────────
export async function getAiVisibilityByDomain(
  domain: string,
): Promise<AiVisibilityDetailResponse | null> {
  const website = await getWebsiteByDomain(domain);
  if (!website) return null;
  return getAiVisibility(website.id);
}

export { LABEL_BY_BOT };
