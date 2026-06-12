import {
  db,
  websitesTable,
  websiteTechnicalConfigTable,
  coreWebVitalsSamplesTable,
  crawlFindingsTable,
  structuredDataFindingsTable,
  type Website,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 8.3: Technical SEO Health.
 *
 * For a deterministic subset of tracked websites it seeds a technical crawl
 * config, ~10 weeks of Core Web Vitals history, a current snapshot of crawl
 * findings + structured-data validation results, and a computed technical
 * score folded into `websites.healthScore`.
 *
 * The CWV / findings / structured-data / score generators MUST stay
 * byte-for-byte identical to those in
 * `artifacts/api-server/src/lib/technicalSeoService.ts` (and the perf-score
 * blend in `healthService.ts`) so live crawls continue the same trend lines.
 *
 * Re-running is safe — it clears and re-inserts the Phase 8.3 tables.
 */

// ── Deterministic generators (mirror technicalSeoService.ts exactly) ─────────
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

function dayNumber(dateStr: string): number {
  return Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 86400000);
}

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

const CWV_PAGE_COUNT = 6;
const CWV_DEVICES = ["mobile", "desktop"] as const;
type CwvDevice = (typeof CWV_DEVICES)[number];

function pageUrl(domain: string, path: string): string {
  return `https://${domain}${path}`;
}

function crawlPages(crawlDepth: number): string[] {
  const n = Math.min(PAGE_PATHS.length, Math.max(5, crawlDepth * 4));
  return PAGE_PATHS.slice(0, n);
}

function cwvPages(): string[] {
  return PAGE_PATHS.slice(0, CWV_PAGE_COUNT);
}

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

type CwvValues = { lcpMs: number; inpMs: number; cls: number; status: CwvStatus };

function cwvForDate(domain: string, path: string, device: CwvDevice, day: number): CwvValues {
  const quality = mulberry32(hashString(`${domain}|${path}|quality`))();
  const wobble = mulberry32(hashString(`${domain}|${path}|${device}|${day}`))();
  const driftDir = mulberry32(hashString(`${domain}|${path}|drift`))() < 0.5 ? -1 : 1;
  const drift = (driftDir * (day % 30)) / 30;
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
  probability: number;
  maxCount: number;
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

type GeneratedFinding = {
  issueType: IssueType;
  severity: Severity;
  pageUrl: string;
  detail: string;
};

function findingsForSite(domain: string, crawlDepth: number, day: number): GeneratedFinding[] {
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

type SchemaType = "product" | "local_business" | "faq" | "review" | "breadcrumb" | "organization";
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

type GeneratedSdFinding = {
  pageUrl: string;
  schemaType: SchemaType;
  status: SdStatus;
  message: string;
};

function structuredDataForSite(domain: string, day: number): GeneratedSdFinding[] {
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

const SEVERITY_PENALTY: Record<Severity, number> = {
  critical: 14,
  high: 7,
  medium: 3,
  low: 1,
};

function computeTechnicalScore(
  findings: { severity: Severity }[],
  cwvLatest: { status: CwvStatus }[],
  sd: { status: SdStatus }[],
): number {
  let score = 100;
  for (const f of findings) score -= SEVERITY_PENALTY[f.severity];

  if (cwvLatest.length > 0) {
    const poor = cwvLatest.filter((c) => c.status === "poor").length;
    const ni = cwvLatest.filter((c) => c.status === "needs_improvement").length;
    const cwvPenalty = (poor * 6 + ni * 3) / cwvLatest.length;
    score -= Math.round(cwvPenalty * 4);
  }

  for (const s of sd) {
    if (s.status === "error") score -= 5;
    else if (s.status === "warning") score -= 1;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

// Mirror healthService.computePerfScore exactly.
function computePerfScore(website: Website): number {
  const avgPos = Number(website.avgPosition7d) || 0;
  const ctr = Number(website.ctr7d) || 0;
  const clicksChange = Number(website.clicksChange) || 0;

  const positionScore = avgPos <= 0 ? 50 : clamp(100 - (avgPos - 1) * 5, 0, 100);
  const ctrScore = clamp(ctr * 1000, 0, 100);
  const trendScore = clamp(50 + clicksChange, 0, 100);

  return Math.round(0.4 * positionScore + 0.3 * ctrScore + 0.3 * trendScore);
}

// ── Seed config ──────────────────────────────────────────────────────────────
const NUM_TRACKED_SITES = 12;
const CWV_WEEKS = 10;
const DEFAULT_CRAWL_DEPTH = 3;
const DEFAULT_CRAWL_RATE = 60;

function weeklyDates(weeks: number): string[] {
  const dates: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 7 * 24 * 60 * 60 * 1000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

async function main() {
  const websites = await db.select().from(websitesTable);
  if (websites.length === 0) {
    console.error("No websites found — run the base seed first.");
    process.exit(1);
  }

  // Clear Phase 8.3 tables.
  await db.delete(coreWebVitalsSamplesTable);
  await db.delete(crawlFindingsTable);
  await db.delete(structuredDataFindingsTable);
  await db.delete(websiteTechnicalConfigTable);

  const tracked = [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0))
    .slice(0, NUM_TRACKED_SITES);

  const dates = weeklyDates(CWV_WEEKS);
  const latestDate = dates[dates.length - 1];
  const latestDay = dayNumber(latestDate);

  let cwvCount = 0;
  let findingCount = 0;
  let sdCount = 0;

  for (const w of tracked) {
    const crawlDepth = DEFAULT_CRAWL_DEPTH;

    // ── Core Web Vitals history ──────────────────────────────────────────────
    let latestCwvStatuses: { status: CwvStatus }[] = [];
    for (const date of dates) {
      const day = dayNumber(date);
      const statusesForDate: { status: CwvStatus }[] = [];
      for (const path of cwvPages()) {
        for (const device of CWV_DEVICES) {
          const v = cwvForDate(w.domain, path, device, day);
          await db
            .insert(coreWebVitalsSamplesTable)
            .values({
              websiteId: w.id,
              pageUrl: pageUrl(w.domain, path),
              device,
              sampleDate: date,
              lcpMs: v.lcpMs,
              inpMs: v.inpMs,
              cls: v.cls.toFixed(3),
              status: v.status,
            })
            .onConflictDoNothing();
          cwvCount++;
          statusesForDate.push({ status: v.status });
        }
      }
      if (date === latestDate) latestCwvStatuses = statusesForDate;
    }

    // ── Crawl findings (current snapshot) ────────────────────────────────────
    const findings = findingsForSite(w.domain, crawlDepth, latestDay);
    for (const f of findings) {
      await db
        .insert(crawlFindingsTable)
        .values({
          websiteId: w.id,
          crawlDate: latestDate,
          issueType: f.issueType,
          severity: f.severity,
          pageUrl: f.pageUrl,
          detail: f.detail,
        })
        .onConflictDoNothing();
      findingCount++;
    }

    // ── Structured data (current snapshot) ───────────────────────────────────
    const sd = structuredDataForSite(w.domain, latestDay);
    for (const s of sd) {
      await db
        .insert(structuredDataFindingsTable)
        .values({
          websiteId: w.id,
          crawlDate: latestDate,
          pageUrl: s.pageUrl,
          schemaType: s.schemaType,
          status: s.status,
          message: s.message,
        })
        .onConflictDoNothing();
      sdCount++;
    }

    // ── Score + config ───────────────────────────────────────────────────────
    const technicalScore = computeTechnicalScore(
      findings.map((f) => ({ severity: f.severity })),
      latestCwvStatuses,
      sd.map((s) => ({ status: s.status })),
    );

    await db.insert(websiteTechnicalConfigTable).values({
      websiteId: w.id,
      crawlDepth,
      crawlRatePerMin: DEFAULT_CRAWL_RATE,
      enabled: true,
      lastCrawledAt: new Date(`${latestDate}T06:15:00Z`),
      technicalScore,
      lastScoredAt: new Date(`${latestDate}T06:15:00Z`),
    });

    // ── Recompute overall health (blend technical + perf) ────────────────────
    const perf = computePerfScore(w);
    const healthScore = clamp(Math.round(0.5 * technicalScore + 0.5 * perf), 0, 100);
    await db
      .update(websitesTable)
      .set({ healthScore, updatedAt: new Date() })
      .where(eq(websitesTable.id, w.id));
  }

  console.log(
    `Phase 8.3 seed complete: ${cwvCount} CWV samples, ${findingCount} crawl findings, ` +
      `${sdCount} structured-data rows across ${tracked.length} tracked sites.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
