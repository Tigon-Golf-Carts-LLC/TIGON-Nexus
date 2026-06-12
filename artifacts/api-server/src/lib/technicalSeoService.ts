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

// ── Deterministic generators (shared shape with scripts/seedPhase83) ─────────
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

// ── Page model ────────────────────────────────────────────────────────────────
// Representative dealership page paths. Crawl breadth scales with crawlDepth.
const PAGE_PATHS = [
  "/",
  "/products",
  "/financing",
  "/locations",
  "/about",
  "/contact",
  "/service",
  "/parts",
  "/blog",
  "/inventory",
  "/golf-carts/electric",
  "/golf-carts/gas",
  "/faq",
  "/reviews",
  "/warranty",
  "/specials",
  "/golf-carts/used",
  "/accessories",
  "/financing/apply",
  "/locations/orlando",
] as const;

// The handful of "key pages" sampled for Core Web Vitals.
const CWV_PAGE_COUNT = 6;
export const CWV_DEVICES = ["mobile", "desktop"] as const;
type CwvDevice = (typeof CWV_DEVICES)[number];

function pageUrl(domain: string, path: string): string {
  return `https://${domain}${path}`;
}

/** Pages reachable within the configured crawl depth (deterministic). */
function crawlPages(crawlDepth: number): string[] {
  const n = Math.min(PAGE_PATHS.length, Math.max(5, crawlDepth * 4));
  return PAGE_PATHS.slice(0, n);
}

function cwvPages(): string[] {
  return PAGE_PATHS.slice(0, CWV_PAGE_COUNT);
}

// ── Core Web Vitals ───────────────────────────────────────────────────────────
type CwvStatus = "good" | "needs_improvement" | "poor";

function rateMetric(value: number, good: number, poor: number): CwvStatus {
  if (value <= good) return "good";
  if (value <= poor) return "needs_improvement";
  return "poor";
}

function worstStatus(...statuses: CwvStatus[]): CwvStatus {
  const rank: Record<CwvStatus, number> = { good: 0, needs_improvement: 1, poor: 2 };
  return statuses.reduce((w, s) => (rank[s] > rank[w] ? s : w), "good" as CwvStatus);
}

export type CwvValues = {
  lcpMs: number;
  inpMs: number;
  cls: number;
  status: CwvStatus;
};

/** Deterministic Core Web Vitals for a page/device on a given day. */
export function cwvForDate(
  domain: string,
  path: string,
  device: CwvDevice,
  day: number,
): CwvValues {
  // Stable per-page baseline quality in [0,1]; higher = faster.
  const quality = mulberry32(hashString(`${domain}|${path}|quality`))();
  const wobble = mulberry32(hashString(`${domain}|${path}|${device}|${day}`))();
  // Gentle drift over time (improving or regressing).
  const driftDir = mulberry32(hashString(`${domain}|${path}|drift`))() < 0.5 ? -1 : 1;
  const drift = (driftDir * (day % 30)) / 30; // -1..1 scaled
  const deviceFactor = device === "mobile" ? 1 : 0.68;

  const slow = Math.max(0, Math.min(1, 1 - quality + wobble * 0.25 + drift * 0.15));

  const lcpMs = Math.round((1500 + slow * 4200) * deviceFactor);
  const inpMs = Math.round((70 + slow * 520) * deviceFactor);
  const cls = +Math.max(0, (0.02 + slow * 0.32) * (device === "mobile" ? 1 : 0.8)).toFixed(3);

  const status = worstStatus(
    rateMetric(lcpMs, 2500, 4000),
    rateMetric(inpMs, 200, 500),
    rateMetric(cls, 0.1, 0.25),
  );
  return { lcpMs, inpMs, cls, status };
}

// ── Crawl findings ────────────────────────────────────────────────────────────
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

type IssueDef = {
  type: IssueType;
  severity: Severity;
  probability: number; // chance the site has this issue at all
  maxCount: number; // max affected pages
  detail: (path: string) => string;
};

const ISSUE_DEFS: IssueDef[] = [
  {
    type: "noindex_with_traffic",
    severity: "critical",
    probability: 0.28,
    maxCount: 2,
    detail: (p) => `${p} carries a noindex directive but is receiving organic traffic.`,
  },
  {
    type: "broken_link",
    severity: "high",
    probability: 0.55,
    maxCount: 4,
    detail: (p) => `Internal link on ${p} returns HTTP 404.`,
  },
  {
    type: "missing_title",
    severity: "high",
    probability: 0.4,
    maxCount: 3,
    detail: (p) => `${p} is missing a <title> tag.`,
  },
  {
    type: "missing_h1",
    severity: "medium",
    probability: 0.45,
    maxCount: 3,
    detail: (p) => `${p} has no <h1> heading.`,
  },
  {
    type: "redirect_chain",
    severity: "medium",
    probability: 0.4,
    maxCount: 3,
    detail: (p) => `${p} resolves through a 3-hop redirect chain.`,
  },
  {
    type: "duplicate_title",
    severity: "medium",
    probability: 0.5,
    maxCount: 4,
    detail: (p) => `Title tag on ${p} is duplicated across multiple pages.`,
  },
  {
    type: "orphan_page",
    severity: "medium",
    probability: 0.35,
    maxCount: 3,
    detail: (p) => `${p} has no internal links pointing to it (orphan page).`,
  },
  {
    type: "duplicate_meta_description",
    severity: "low",
    probability: 0.5,
    maxCount: 5,
    detail: (p) => `Meta description on ${p} is duplicated elsewhere.`,
  },
  {
    type: "missing_meta_description",
    severity: "low",
    probability: 0.55,
    maxCount: 5,
    detail: (p) => `${p} is missing a meta description.`,
  },
  {
    type: "oversized_image",
    severity: "low",
    probability: 0.6,
    maxCount: 6,
    detail: (p) => `${p} loads an image larger than 1 MB.`,
  },
];

export type GeneratedFinding = {
  issueType: IssueType;
  severity: Severity;
  pageUrl: string;
  detail: string;
};

/** Deterministic set of crawl findings for a site, scoped to crawl depth. */
export function findingsForSite(domain: string, crawlDepth: number, day: number): GeneratedFinding[] {
  const pages = crawlPages(crawlDepth);
  const findings: GeneratedFinding[] = [];
  const weekBucket = Math.floor(day / 7);

  for (const def of ISSUE_DEFS) {
    const rng = mulberry32(hashString(`${domain}|${def.type}|${weekBucket}`));
    if (rng() >= def.probability) continue;
    const count = 1 + Math.floor(rng() * def.maxCount);
    const chosen = new Set<string>();
    let guard = 0;
    while (chosen.size < count && guard < count * 4) {
      const idx = Math.floor(rng() * pages.length);
      chosen.add(pages[idx]);
      guard++;
    }
    for (const path of chosen) {
      findings.push({
        issueType: def.type,
        severity: def.severity,
        pageUrl: pageUrl(domain, path),
        detail: def.detail(path),
      });
    }
  }
  return findings;
}

// ── Structured-data validation ─────────────────────────────────────────────────
type SchemaType =
  | "product"
  | "local_business"
  | "faq"
  | "review"
  | "breadcrumb"
  | "organization";
type SdStatus = "valid" | "warning" | "error";

const SD_CANDIDATES: { path: string; type: SchemaType }[] = [
  { path: "/", type: "organization" },
  { path: "/", type: "local_business" },
  { path: "/locations", type: "local_business" },
  { path: "/products", type: "product" },
  { path: "/inventory", type: "product" },
  { path: "/golf-carts/electric", type: "product" },
  { path: "/products", type: "breadcrumb" },
  { path: "/faq", type: "faq" },
  { path: "/reviews", type: "review" },
];

const SD_MESSAGES: Record<SchemaType, { warning: string; error: string }> = {
  product: {
    warning: "Product schema is missing the recommended 'aggregateRating' field.",
    error: "Product schema is missing required 'offers.price' — blocks rich results.",
  },
  local_business: {
    warning: "LocalBusiness schema is missing 'openingHours'.",
    error: "LocalBusiness schema is missing required 'address' — blocks rich results.",
  },
  faq: {
    warning: "FAQPage schema has a question with empty 'acceptedAnswer' text.",
    error: "FAQPage schema has malformed 'mainEntity' markup.",
  },
  review: {
    warning: "Review schema is missing 'author'.",
    error: "Review schema is missing required 'reviewRating' — blocks rich results.",
  },
  breadcrumb: {
    warning: "BreadcrumbList is missing 'position' on one item.",
    error: "BreadcrumbList 'itemListElement' is empty.",
  },
  organization: {
    warning: "Organization schema is missing 'logo'.",
    error: "Organization schema has an invalid 'url' value.",
  },
};

export type GeneratedSdFinding = {
  pageUrl: string;
  schemaType: SchemaType;
  status: SdStatus;
  message: string;
};

/** Deterministic structured-data validation results for a site. */
export function structuredDataForSite(domain: string, day: number): GeneratedSdFinding[] {
  const weekBucket = Math.floor(day / 7);
  return SD_CANDIDATES.map(({ path, type }) => {
    const r = mulberry32(hashString(`${domain}|sd|${path}|${type}|${weekBucket}`))();
    let status: SdStatus;
    let message: string;
    if (r < 0.6) {
      status = "valid";
      message = "Valid — eligible for rich results.";
    } else if (r < 0.85) {
      status = "warning";
      message = SD_MESSAGES[type].warning;
    } else {
      status = "error";
      message = SD_MESSAGES[type].error;
    }
    return { pageUrl: pageUrl(domain, path), schemaType: type, status, message };
  });
}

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run a (simulated) technical crawl for one site at a given date: refresh CWV
 * samples, on-page findings, and structured-data results, then recompute the
 * site's technical + overall health score. Findings/structured-data represent
 * the current snapshot (older snapshots are pruned); CWV retains history.
 */
export async function crawlSite(
  website: Website,
  config: TechnicalConfig,
  date: string,
): Promise<number> {
  const day = dayNumber(date);

  // Simulated crawl traversal: walk the site's pages at the configured rate.
  // `crawlRatePerMin` bounds how fast the (simulated) crawler visits pages, so a
  // lower rate genuinely makes a crawl take longer. `crawlDepth` bounds breadth.
  const visitedPages = crawlPages(config.crawlDepth);
  const msPerPage = config.crawlRatePerMin > 0 ? 60_000 / config.crawlRatePerMin : 0;
  if (msPerPage > 0) {
    for (let visited = 0; visited < visitedPages.length; visited++) {
      await sleep(msPerPage);
    }
  }

  // Core Web Vitals (history retained).
  const cwvRows: CwvSampleInsert[] = [];
  for (const path of cwvPages()) {
    for (const device of CWV_DEVICES) {
      const v = cwvForDate(website.domain, path, device, day);
      cwvRows.push({
        websiteId: website.id,
        pageUrl: pageUrl(website.domain, path),
        device,
        sampleDate: date,
        lcpMs: v.lcpMs,
        inpMs: v.inpMs,
        cls: v.cls.toFixed(3),
        status: v.status,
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

  const findings = findingsForSite(website.domain, config.crawlDepth, day);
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

  const sd = structuredDataForSite(website.domain, day);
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

  for (const website of websites) {
    const config = await ensureTechnicalConfig(website.id, null);
    if (!config.enabled) continue;
    if (!force && !isDue(config)) continue;
    findingsWritten += await crawlSite(website, config, date);
    sitesCrawled++;
  }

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

  // Trend over mobile samples (the stricter field-data view).
  const trend = dates.map((date) => {
    const mobile = samples.filter((s) => s.sampleDate === date && s.device === "mobile");
    const n = mobile.length || 1;
    const lcpMs = Math.round(mobile.reduce((sum, s) => sum + s.lcpMs, 0) / n);
    const inpMs = Math.round(mobile.reduce((sum, s) => sum + s.inpMs, 0) / n);
    const cls = +(mobile.reduce((sum, s) => sum + Number(s.cls), 0) / n).toFixed(3);
    const passRate = +((mobile.filter((s) => s.status === "good").length / n) * 100).toFixed(1);
    return { date, lcpMs, inpMs, cls, passRate };
  });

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
