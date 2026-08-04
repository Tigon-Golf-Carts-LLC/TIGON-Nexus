import {
  db,
  websitesTable,
  websiteTechnicalConfigTable,
  coreWebVitalsSamplesTable,
  crawlFindingsTable,
  structuredDataFindingsTable,
  syncJobsTable,
  type Website,
  type TechnicalConfig,
  type CrawlFinding,
  type CwvSample,
  type StructuredDataFinding,
} from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import { recomputeHealthScore } from "./healthService";
import { logger } from "./logger";
import { alertZeroWorkRun } from "./ingestionWatchdog";
import { measureCwv } from "./pagespeed";
import { crawlSiteReal } from "./siteCrawler";

// ── Shared rating types ──────────────────────────────────────────────────────
// Data is collected live (PageSpeed Insights + real crawler); these unions match
// the DB enums and are consumed by scoring + read aggregations below.
export const CWV_DEVICES = ["mobile", "desktop"] as const;
type CwvDevice = (typeof CWV_DEVICES)[number];
type CwvStatus = "good" | "needs_improvement" | "poor";

type Severity = "critical" | "high" | "medium" | "low";
type IssueType =
  | "broken_link"
  | "redirect_chain"
  | "missing_title"
  | "duplicate_title"
  | "missing_meta_description"
  | "duplicate_meta_description"
  | "missing_h1"
  | "noindex_with_traffic"
  | "orphan_page"
  | "oversized_image";

type SchemaType =
  | "product"
  | "local_business"
  | "faq"
  | "review"
  | "breadcrumb"
  | "organization";
type SdStatus = "valid" | "warning" | "error";

// ── Technical health score ─────────────────────────────────────────────────────
const SEVERITY_PENALTY: Record<Severity, number> = {
  critical: 14,
  high: 7,
  medium: 3,
  low: 1,
};

export function computeTechnicalScore(
  findings: { severity: Severity }[],
  cwvLatest: { status: CwvStatus }[],
  sd: { status: SdStatus }[],
): number {
  let score = 100;
  for (const f of findings) score -= SEVERITY_PENALTY[f.severity];

  // Core Web Vitals: penalize by share of non-good page samples.
  if (cwvLatest.length > 0) {
    const poor = cwvLatest.filter((c) => c.status === "poor").length;
    const ni = cwvLatest.filter((c) => c.status === "needs_improvement").length;
    const cwvPenalty = ((poor * 6 + ni * 3) / cwvLatest.length);
    score -= Math.round(cwvPenalty * 4);
  }

  // Structured data: errors block rich results; warnings are minor.
  for (const s of sd) {
    if (s.status === "error") score -= 5;
    else if (s.status === "warning") score -= 1;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

// ── Config helpers ──────────────────────────────────────────────────────────────
export type TechnicalConfigResponse = {
  websiteId: number;
  crawlDepth: number;
  crawlRatePerMin: number;
  enabled: boolean;
  lastCrawledAt: string | null;
  technicalScore: number | null;
  lastScoredAt: string | null;
};

function formatConfig(websiteId: number, c: TechnicalConfig | undefined): TechnicalConfigResponse {
  return {
    websiteId,
    crawlDepth: c?.crawlDepth ?? 3,
    crawlRatePerMin: c?.crawlRatePerMin ?? 60,
    enabled: c?.enabled ?? true,
    lastCrawledAt: c?.lastCrawledAt ? c.lastCrawledAt.toISOString() : null,
    technicalScore: c?.technicalScore ?? null,
    lastScoredAt: c?.lastScoredAt ? c.lastScoredAt.toISOString() : null,
  };
}

export async function getTechnicalConfig(websiteId: number): Promise<TechnicalConfigResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;
  const config = await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  });
  return formatConfig(websiteId, config);
}

export async function upsertTechnicalConfig(
  websiteId: number,
  patch: { crawlDepth?: number; crawlRatePerMin?: number; enabled?: boolean },
  updatedByUserId: number | null,
): Promise<TechnicalConfig> {
  const existing = await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  });
  if (existing) {
    const [updated] = await db
      .update(websiteTechnicalConfigTable)
      .set({
        crawlDepth: patch.crawlDepth ?? existing.crawlDepth,
        crawlRatePerMin: patch.crawlRatePerMin ?? existing.crawlRatePerMin,
        enabled: patch.enabled ?? existing.enabled,
        updatedByUserId,
        updatedAt: new Date(),
      })
      .where(eq(websiteTechnicalConfigTable.websiteId, websiteId))
      .returning();
    return updated;
  }
  const [created] = await db
    .insert(websiteTechnicalConfigTable)
    .values({
      websiteId,
      crawlDepth: patch.crawlDepth ?? 3,
      crawlRatePerMin: patch.crawlRatePerMin ?? 60,
      enabled: patch.enabled ?? true,
      updatedByUserId,
    })
    .returning();
  return created;
}

/** Ensure a config row exists (default depth/rate/enabled). No-op if present. */
export async function ensureTechnicalConfig(
  websiteId: number,
  updatedByUserId: number | null,
): Promise<TechnicalConfig> {
  const existing = await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  });
  if (existing) return existing;
  const [created] = await db
    .insert(websiteTechnicalConfigTable)
    .values({ websiteId, updatedByUserId })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  return (await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  }))!;
}

// ── Crawl execution ─────────────────────────────────────────────────────────────
function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

// Number of real pages (homepage first) sampled for Core Web Vitals per site.
// Kept small because each page costs 2 PageSpeed Insights calls (mobile+desktop)
// and PSI is slow + rate-limited across 400+ sites.
const CWV_REAL_PAGE_COUNT = 3;

/**
 * Run a REAL technical crawl for one site at a given date: fetch live pages and
 * measure Core Web Vitals (Google PageSpeed Insights / CrUX field data with a
 * Lighthouse lab fallback), collect on-page + link findings and structured-data
 * validation from the crawled HTML, then recompute the site's technical +
 * overall health score. Findings/structured-data represent the current snapshot
 * (older snapshots are pruned); CWV retains history.
 *
 * Core Web Vitals require GOOGLE_PAGESPEED_API_KEY; without it the CWV step is
 * skipped (no fabricated samples) while findings + structured data still run.
 */
export async function crawlSite(
  website: Website,
  config: TechnicalConfig,
  date: string,
): Promise<number> {
  const hasTraffic = website.clicks7d > 0;

  // ── Real on-page crawl (also paces itself via crawlRatePerMin) ──
  const crawl = await crawlSiteReal(website.domain, config.crawlDepth, {
    hasTraffic,
    ratePerMin: config.crawlRatePerMin,
  });

  // ── Core Web Vitals via PageSpeed Insights (history retained) ──
  // Sample the homepage first, then a few additional real pages we crawled.
  const cwvTargets =
    crawl.pages.length > 0
      ? crawl.pages.slice(0, CWV_REAL_PAGE_COUNT)
      : [`https://${website.domain}/`];
  const cwvRows: CwvSampleInsert[] = [];
  for (const url of cwvTargets) {
    for (const device of CWV_DEVICES) {
      const m = await measureCwv(url, device);
      if (!m) continue; // missing key / failure / no field+lab data — skip
      cwvRows.push({
        websiteId: website.id,
        pageUrl: url,
        device,
        sampleDate: date,
        lcpMs: m.lcpMs,
        inpMs: m.inpMs,
        cls: m.cls.toFixed(3),
        status: m.status,
      });
    }
  }
  for (const row of cwvRows) {
    await db.insert(coreWebVitalsSamplesTable).values(row).onConflictDoNothing();
  }

  // Crawl findings + structured data are a current snapshot — prune prior.
  await db.delete(crawlFindingsTable).where(eq(crawlFindingsTable.websiteId, website.id));
  await db
    .delete(structuredDataFindingsTable)
    .where(eq(structuredDataFindingsTable.websiteId, website.id));

  const findings = crawl.findings;
  for (const f of findings) {
    await db
      .insert(crawlFindingsTable)
      .values({
        websiteId: website.id,
        crawlDate: date,
        issueType: f.issueType,
        severity: f.severity,
        pageUrl: f.pageUrl,
        detail: f.detail,
      })
      .onConflictDoNothing();
  }

  const sd = crawl.structuredData;
  for (const s of sd) {
    await db
      .insert(structuredDataFindingsTable)
      .values({
        websiteId: website.id,
        crawlDate: date,
        pageUrl: s.pageUrl,
        schemaType: s.schemaType,
        status: s.status,
        message: s.message,
      })
      .onConflictDoNothing();
  }

  // Score from this crawl's data (latest-day CWV only).
  const latestCwv = cwvRows.map((r) => ({ status: r.status }));
  const technicalScore = computeTechnicalScore(
    findings.map((f) => ({ severity: f.severity })),
    latestCwv,
    sd.map((s) => ({ status: s.status })),
  );

  await db
    .update(websiteTechnicalConfigTable)
    .set({ lastCrawledAt: new Date(), technicalScore, lastScoredAt: new Date() })
    .where(eq(websiteTechnicalConfigTable.websiteId, website.id));

  await recomputeHealthScore(website.id);

  return findings.length;
}

type CwvSampleInsert = {
  websiteId: number;
  pageUrl: string;
  device: CwvDevice;
  sampleDate: string;
  lcpMs: number;
  inpMs: number;
  cls: string;
  status: CwvStatus;
};

function isDue(config: TechnicalConfig): boolean {
  if (!config.enabled) return false;
  if (!config.lastCrawledAt) return true;
  const ageMs = Date.now() - config.lastCrawledAt.getTime();
  return ageMs >= 7 * 24 * 60 * 60 * 1000; // weekly
}

export type TechnicalCrawlRunResult = {
  sitesCrawled: number;
  findingsWritten: number;
  message: string;
};

/**
 * Count how many websites a crawl would process right now (ensuring a default
 * config exists for each), without running the crawl. Used to report a planned
 * count when the actual rate-limited crawl runs in the background.
 */
export async function countTechnicalCrawlTargets(force: boolean): Promise<number> {
  const websites = await db.select().from(websitesTable);
  let count = 0;
  for (const website of websites) {
    const config = await ensureTechnicalConfig(website.id, null);
    if (!config.enabled) continue;
    if (!force && !isDue(config)) continue;
    count++;
  }
  return count;
}

export async function runTechnicalCrawl(opts?: {
  force?: boolean;
  actorUserId?: number | null;
  actorEmail?: string | null;
  triggeredBy?: string;
}): Promise<TechnicalCrawlRunResult> {
  const force = opts?.force ?? false;
  // Iterate every website (not just those with a config row) and lazily create a
  // default config so newly added sites are always crawled and scored.
  const websites = await db.select().from(websitesTable);
  const date = todayStr();
  let sitesCrawled = 0;
  let findingsWritten = 0;

  let sitesDue = 0;
  for (const website of websites) {
    const config = await ensureTechnicalConfig(website.id, null);
    if (!config.enabled) continue;
    if (!force && !isDue(config)) continue;
    sitesDue++;
    try {
      findingsWritten += await crawlSite(website, config, date);
      sitesCrawled++;
    } catch (err) {
      // One site failing must not abort the whole run (and would otherwise
      // hide a systemic outage from the zero-work watchdog below).
      logger.warn({ err, websiteId: website.id }, "Technical crawl failed for site");
    }
  }

  // Watchdog: sites were due but nothing got crawled — ingestion silently stopped.
  await alertZeroWorkRun({
    source: "technical_crawler",
    configuredCount: sitesDue,
    processedCount: sitesCrawled,
    configuredNoun: "site(s) due for crawling",
  });

  const message = `Crawled ${sitesCrawled} site(s); recorded ${findingsWritten} finding(s).`;
  await db.insert(syncJobsTable).values({
    source: "technical_crawler",
    status: "completed",
    progress: 100,
    propertiesSynced: sitesCrawled,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "technical.crawl_run",
    entityType: "technical",
    entityId: null,
    summary: message,
    metadata: { sitesCrawled, findingsWritten, triggeredBy: opts?.triggeredBy ?? "manual" },
  });
  logger.info({ sitesCrawled, findingsWritten }, "Technical crawl run complete");

  return { sitesCrawled, findingsWritten, message };
}

// ── Read aggregations ────────────────────────────────────────────────────────────
export type TechnicalHealthResponse = {
  websiteId: number;
  domain: string;
  technicalScore: number | null;
  healthScore: number;
  lastCrawledAt: string | null;
  latestCrawlDate: string | null;
  cwv: {
    latest: {
      pageUrl: string;
      device: CwvDevice;
      lcpMs: number;
      inpMs: number;
      cls: number;
      status: CwvStatus;
    }[];
    trend: { date: string; lcpMs: number; inpMs: number; cls: number; passRate: number }[];
  };
  findings: {
    bySeverity: { critical: number; high: number; medium: number; low: number };
    items: { issueType: string; severity: Severity; pageUrl: string; detail: string }[];
  };
  structuredData: {
    summary: { valid: number; warning: number; error: number };
    items: { pageUrl: string; schemaType: string; status: SdStatus; message: string }[];
  };
};

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export async function getTechnicalHealth(websiteId: number): Promise<TechnicalHealthResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
  if (!website) return null;

  const config = await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  });

  const cwvSamples = await db
    .select()
    .from(coreWebVitalsSamplesTable)
    .where(eq(coreWebVitalsSamplesTable.websiteId, websiteId))
    .orderBy(asc(coreWebVitalsSamplesTable.sampleDate));

  const findings = await db
    .select()
    .from(crawlFindingsTable)
    .where(eq(crawlFindingsTable.websiteId, websiteId));

  const sd = await db
    .select()
    .from(structuredDataFindingsTable)
    .where(eq(structuredDataFindingsTable.websiteId, websiteId));

  return {
    websiteId,
    domain: website.domain,
    technicalScore: config?.technicalScore ?? null,
    healthScore: website.healthScore,
    lastCrawledAt: config?.lastCrawledAt ? config.lastCrawledAt.toISOString() : null,
    latestCrawlDate: findings.length ? findings[0].crawlDate : null,
    cwv: buildCwv(cwvSamples),
    findings: buildFindings(findings),
    structuredData: buildStructuredData(sd),
  };
}

function buildCwv(samples: CwvSample[]): TechnicalHealthResponse["cwv"] {
  const dates = [...new Set(samples.map((s) => s.sampleDate))].sort();
  const latestDate = dates.length ? dates[dates.length - 1] : null;

  const latest = samples
    .filter((s) => s.sampleDate === latestDate)
    .map((s) => ({
      pageUrl: s.pageUrl,
      device: s.device as CwvDevice,
      lcpMs: s.lcpMs,
      inpMs: s.inpMs,
      cls: Number(s.cls),
      status: s.status as CwvStatus,
    }))
    .sort((a, b) => a.pageUrl.localeCompare(b.pageUrl) || a.device.localeCompare(b.device));

  // Trend over mobile samples (the stricter field-data view). Dates without any
  // mobile sample (e.g. a partial PageSpeed failure that only yielded desktop)
  // are skipped rather than emitting fabricated zero metrics.
  const trend = dates
    .map((date) => {
      const mobile = samples.filter((s) => s.sampleDate === date && s.device === "mobile");
      if (mobile.length === 0) return null;
      const n = mobile.length;
      const lcpMs = Math.round(mobile.reduce((sum, s) => sum + s.lcpMs, 0) / n);
      const inpMs = Math.round(mobile.reduce((sum, s) => sum + s.inpMs, 0) / n);
      const cls = +(mobile.reduce((sum, s) => sum + Number(s.cls), 0) / n).toFixed(3);
      const passRate = +((mobile.filter((s) => s.status === "good").length / n) * 100).toFixed(1);
      return { date, lcpMs, inpMs, cls, passRate };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  return { latest, trend };
}

function buildFindings(rows: CrawlFinding[]): TechnicalHealthResponse["findings"] {
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const r of rows) bySeverity[r.severity as Severity]++;
  const items = [...rows]
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity as Severity] - SEVERITY_ORDER[b.severity as Severity] ||
        a.issueType.localeCompare(b.issueType),
    )
    .map((r) => ({
      issueType: r.issueType,
      severity: r.severity as Severity,
      pageUrl: r.pageUrl,
      detail: r.detail,
    }));
  return { bySeverity, items };
}

function buildStructuredData(rows: StructuredDataFinding[]): TechnicalHealthResponse["structuredData"] {
  const summary = { valid: 0, warning: 0, error: 0 };
  for (const r of rows) summary[r.status as SdStatus]++;
  const statusRank: Record<SdStatus, number> = { error: 0, warning: 1, valid: 2 };
  const items = [...rows]
    .sort(
      (a, b) =>
        statusRank[a.status as SdStatus] - statusRank[b.status as SdStatus] ||
        a.schemaType.localeCompare(b.schemaType),
    )
    .map((r) => ({
      pageUrl: r.pageUrl,
      schemaType: r.schemaType,
      status: r.status as SdStatus,
      message: r.message,
    }));
  return { summary, items };
}

// ── Portfolio-wide issues ────────────────────────────────────────────────────────
export type TechnicalIssueRow = {
  websiteId: number;
  domain: string;
  issueType: string;
  severity: Severity;
  pageUrl: string;
  detail: string;
  crawlDate: string;
};

export async function getPortfolioIssues(filters?: {
  severity?: string;
  issueType?: string;
  search?: string;
}): Promise<TechnicalIssueRow[]> {
  const rows = await db
    .select({
      websiteId: crawlFindingsTable.websiteId,
      domain: websitesTable.domain,
      issueType: crawlFindingsTable.issueType,
      severity: crawlFindingsTable.severity,
      pageUrl: crawlFindingsTable.pageUrl,
      detail: crawlFindingsTable.detail,
      crawlDate: crawlFindingsTable.crawlDate,
    })
    .from(crawlFindingsTable)
    .innerJoin(websitesTable, eq(crawlFindingsTable.websiteId, websitesTable.id));

  let result = rows.map((r) => ({
    websiteId: r.websiteId,
    domain: r.domain,
    issueType: r.issueType as string,
    severity: r.severity as Severity,
    pageUrl: r.pageUrl,
    detail: r.detail,
    crawlDate: r.crawlDate,
  }));

  if (filters?.severity) {
    result = result.filter((r) => r.severity === filters.severity);
  }
  if (filters?.issueType) {
    result = result.filter((r) => r.issueType === filters.issueType);
  }
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    result = result.filter(
      (r) =>
        r.domain.toLowerCase().includes(q) ||
        r.pageUrl.toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q),
    );
  }

  result.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.domain.localeCompare(b.domain) ||
      a.issueType.localeCompare(b.issueType),
  );
  return result;
}

// ── AI context + MCP ───────────────────────────────────────────────────────────
export async function buildTechnicalContext(
  websiteId: number,
): Promise<Record<string, unknown> | null> {
  const health = await getTechnicalHealth(websiteId);
  if (!health) return null;
  const { findings, structuredData, cwv, technicalScore } = health;
  if (technicalScore == null && findings.items.length === 0 && cwv.latest.length === 0) {
    return null;
  }
  const latestTrend = cwv.trend.length ? cwv.trend[cwv.trend.length - 1] : null;
  return {
    technicalScore,
    coreWebVitals: latestTrend
      ? {
          mobileAvgLcpMs: latestTrend.lcpMs,
          mobileAvgInpMs: latestTrend.inpMs,
          mobileAvgCls: latestTrend.cls,
          mobilePassRatePct: latestTrend.passRate,
          failingPages: cwv.latest
            .filter((c) => c.status !== "good")
            .map((c) => ({ pageUrl: c.pageUrl, device: c.device, status: c.status })),
        }
      : null,
    issueCounts: findings.bySeverity,
    topIssues: findings.items.slice(0, 10).map((f) => ({
      issueType: f.issueType,
      severity: f.severity,
      pageUrl: f.pageUrl,
    })),
    structuredDataErrors: structuredData.items
      .filter((s) => s.status === "error")
      .map((s) => ({ schemaType: s.schemaType, pageUrl: s.pageUrl, message: s.message })),
  };
}

export async function getTechnicalIssuesByDomain(domain: string): Promise<TechnicalHealthResponse | null> {
  const website = await db.query.websitesTable.findFirst({ where: eq(websitesTable.domain, domain) });
  if (!website) return null;
  return getTechnicalHealth(website.id);
}
