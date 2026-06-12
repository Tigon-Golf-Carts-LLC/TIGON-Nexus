import {
  db,
  websitesTable,
  aiCrawlerActivityTable,
  aiRobotsAuditTable,
  serpFeatureOwnershipTable,
  type Website,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 8.4: AI Search Visibility.
 *
 * For the same tracked-site cohort it seeds ~90 days of per-bot AI crawler
 * activity, a current robots.txt/llms.txt audit snapshot, and a computed
 * AI Visibility Score per site (stored on `websites.aiVisibilityScore`).
 *
 * AI Overview citations are NOT seeded here — they reuse the Module 8.1 SERP
 * feature-ownership table (feature "ai_overview"), so run the SERP seed first.
 *
 * The generators below MUST stay byte-for-byte identical to those in
 * `artifacts/api-server/src/lib/aiVisibilityService.ts` so live checks continue
 * the same trend lines. Re-running is safe — it clears and re-inserts the
 * Phase 8.4 tables.
 */

// ── Deterministic generators (mirror aiVisibilityService.ts exactly) ─────────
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

type AiBotKey =
  | "gptbot"
  | "claudebot"
  | "perplexitybot"
  | "google_extended"
  | "bingbot_copilot"
  | "amazonbot"
  | "bytespider"
  | "other";

type AiBotDef = { bot: AiBotKey; label: string; weight: number };

const AI_BOTS: AiBotDef[] = [
  { bot: "gptbot", label: "GPTBot (OpenAI)", weight: 0.3 },
  { bot: "claudebot", label: "ClaudeBot (Anthropic)", weight: 0.18 },
  { bot: "google_extended", label: "Google-Extended", weight: 0.16 },
  { bot: "perplexitybot", label: "PerplexityBot", weight: 0.14 },
  { bot: "bingbot_copilot", label: "Bingbot (Copilot)", weight: 0.1 },
  { bot: "amazonbot", label: "Amazonbot", weight: 0.05 },
  { bot: "bytespider", label: "Bytespider (TikTok)", weight: 0.04 },
  { bot: "other", label: "Other AI agents", weight: 0.03 },
];

const NAMED_BOTS = AI_BOTS.filter((b) => b.bot !== "other");
const AI_SHARE_OF_BOTS = 0.35;

function aiDailyBudget(website: Website): number {
  if (website.cfRequests7d == null) return 0;
  const dailyRequests = website.cfRequests7d / 7;
  const botPct = website.cfBotPercent != null ? Number(website.cfBotPercent) / 100 : 0.3;
  return Math.max(0, dailyRequests * botPct * AI_SHARE_OF_BOTS);
}

type BotActivity = { requests: number; pagesCrawled: number };

function crawlerActivityForBot(
  domain: string,
  bot: AiBotKey,
  weight: number,
  dailyBudget: number,
  day: number,
): BotActivity {
  if (dailyBudget <= 0) return { requests: 0, pagesCrawled: 0 };
  const rng = mulberry32(hashString(`${domain}|${bot}|${day}`));
  const present = rng() > 0.15;
  const wobble = 0.6 + rng() * 0.8;
  const requests = present ? Math.round(dailyBudget * weight * wobble) : 0;
  const pagesCrawled = Math.round(requests * (0.4 + rng() * 0.4));
  return { requests, pagesCrawled };
}

type RobotsFinding = {
  fileType: "robots_txt" | "llms_txt";
  bot: string | null;
  status: "ok" | "warning" | "blocked" | "missing";
  severity: "critical" | "high" | "medium" | "low";
  detail: string;
};

function robotsAuditForSite(domain: string, day: number): RobotsFinding[] {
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

const SEVERITY_PENALTY_BLOCK = 15;
const LLMS_MISSING_PENALTY = 10;

function computeAiVisibilityScore(opts: {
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

// Latest-date AI Overview citation rate from the SERP feature-ownership table.
async function citationRateForSite(websiteId: number): Promise<number> {
  const rows = await db
    .select()
    .from(serpFeatureOwnershipTable)
    .where(
      and(
        eq(serpFeatureOwnershipTable.websiteId, websiteId),
        eq(serpFeatureOwnershipTable.feature, "ai_overview"),
      ),
    );
  const dates = [...new Set(rows.map((r) => r.snapshotDate))].sort();
  const latestDate = dates.length ? dates[dates.length - 1] : null;
  const latest = rows.filter((r) => r.snapshotDate === latestDate && r.ownerDomain != null);
  if (!latest.length) return 0;
  return Math.round((latest.filter((r) => r.isUs).length / latest.length) * 100);
}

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
  const citationRatePct = await citationRateForSite(website.id);
  const audit = robotsAuditForSite(website.domain, latestDay);
  const blockedBots = audit.filter(
    (f) => f.fileType === "robots_txt" && f.status === "blocked",
  ).length;
  const llmsMissing = audit.some((f) => f.fileType === "llms_txt" && f.status === "missing");
  return computeAiVisibilityScore({ activeBots, citationRatePct, blockedBots, llmsMissing });
}

// ── Seed config ──────────────────────────────────────────────────────────────
const NUM_TRACKED_SITES = 12;
const CRAWLER_DAYS = 90;

function dailyDates(days: number): string[] {
  const dates: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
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

  // Clear Phase 8.4 tables.
  await db.delete(aiCrawlerActivityTable);
  await db.delete(aiRobotsAuditTable);

  const tracked = [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0) || a.id - b.id)
    .slice(0, NUM_TRACKED_SITES);

  const dates = dailyDates(CRAWLER_DAYS);
  const latestDate = dates[dates.length - 1];
  const latestDay = dayNumber(latestDate);

  let activityCount = 0;
  let auditCount = 0;

  for (const w of tracked) {
    const budget = aiDailyBudget(w);

    // ── Per-bot crawler activity history ──────────────────────────────────────
    const activityRows: (typeof aiCrawlerActivityTable.$inferInsert)[] = [];
    for (const date of dates) {
      const day = dayNumber(date);
      for (const b of AI_BOTS) {
        const act = crawlerActivityForBot(w.domain, b.bot, b.weight, budget, day);
        activityRows.push({
          websiteId: w.id,
          sampleDate: date,
          bot: b.bot,
          requests: act.requests,
          pagesCrawled: act.pagesCrawled,
        });
      }
    }
    for (let i = 0; i < activityRows.length; i += 500) {
      await db
        .insert(aiCrawlerActivityTable)
        .values(activityRows.slice(i, i + 500))
        .onConflictDoNothing();
    }
    activityCount += activityRows.length;

    // ── robots.txt / llms.txt audit (current snapshot) ────────────────────────
    for (const f of robotsAuditForSite(w.domain, latestDay)) {
      await db.insert(aiRobotsAuditTable).values({
        websiteId: w.id,
        auditDate: latestDate,
        fileType: f.fileType,
        bot: f.bot as AiBotKey | null,
        status: f.status,
        severity: f.severity,
        detail: f.detail,
      });
      auditCount++;
    }

    // ── Score ─────────────────────────────────────────────────────────────────
    const score = await computeScoreForSite(w, latestDay);
    await db
      .update(websitesTable)
      .set({
        aiVisibilityScore: score,
        aiVisibilityScoredAt: new Date(`${latestDate}T06:45:00Z`),
        updatedAt: new Date(),
      })
      .where(eq(websitesTable.id, w.id));
  }

  console.log(
    `Phase 8.4 seed complete: ${activityCount} crawler-activity rows, ${auditCount} robots/llms ` +
      `audit rows across ${tracked.length} tracked sites.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
