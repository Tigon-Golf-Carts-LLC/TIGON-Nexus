import {
  db,
  websitesTable,
  connectionsTable,
  websiteTopQueriesTable,
  websiteDailyMetricsTable,
  websiteBreakdownsTable,
  aiInsightsTable,
  aiRunsTable,
  aiDigestsTable,
  type AiInsight,
  type AiActionStep,
  type AiRunContextSummary,
  type AiInsightMetricSnapshot,
  type Website,
} from "@workspace/db";
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { assignedSkillInstructions } from "./nexusSkills";
import { logger } from "./logger";
import { buildCompetitorContext } from "./serpService";
import { recentAlertsForContext } from "./alertService";
import { buildTechnicalContext } from "./technicalSeoService";
import { buildAiVisibilityContext } from "./aiVisibilityService";
import { buildAttributionContext } from "./attributionService";
import { buildAnnotationContext } from "./annotationService";
import {
  listPageFocusKeywords,
  listDeclines,
  listStepCompletions,
  listCompetitorNotes,
} from "./serpStrategyService";
import { STRATEGY_LIMITS } from "./strategyLimits";

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 8192;
// Sonnet pricing (USD per 1M tokens). Used to estimate cost from reported usage.
const INPUT_RATE_PER_M = 3.0;
const OUTPUT_RATE_PER_M = 15.0;
// Cache window: don't re-call Claude for the same scope within this many hours.
const CACHE_HOURS = 6;

const CATEGORIES = ["working", "declining", "gap", "quick_win", "trend"] as const;
type Category = (typeof CATEGORIES)[number];
const PRIORITIES = ["high", "medium", "low"] as const;
type Priority = (typeof PRIORITIES)[number];

type Scope = "portfolio" | "site";

// Cost control: prevent concurrent duplicate live generations for the same
// scope/website from stampeding the LLM. Keyed per scope+website for insights,
// plus a single flag for the (portfolio-wide) digest.
export class GenerationInProgressError extends Error {
  constructor(message = "A generation for this scope is already in progress") {
    super(message);
    this.name = "GenerationInProgressError";
  }
}

const insightsInFlight = new Set<string>();
let digestInFlight = false;

export function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * INPUT_RATE_PER_M + (outputTokens / 1_000_000) * OUTPUT_RATE_PER_M;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function captureWebsiteSnapshot(w: Website): AiInsightMetricSnapshot {
  return {
    capturedAt: new Date().toISOString(),
    clicks7d: w.clicks7d,
    impressions7d: w.impressions7d,
    ctr7d: num(w.ctr7d),
    avgPosition7d: num(w.avgPosition7d),
  };
}

export function capturePortfolioSnapshot(websites: Website[]): AiInsightMetricSnapshot {
  const clicks = websites.reduce((s, w) => s + w.clicks7d, 0);
  const impressions = websites.reduce((s, w) => s + w.impressions7d, 0);
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const avgPosition =
    websites.length > 0
      ? websites.reduce((s, w) => s + num(w.avgPosition7d), 0) / websites.length
      : 0;
  return {
    capturedAt: new Date().toISOString(),
    clicks7d: clicks,
    impressions7d: impressions,
    ctr7d: ctr,
    avgPosition7d: avgPosition,
  };
}

// ─── Context aggregation (cost control: summarize before sending) ───────────

async function buildPortfolioContext(): Promise<Record<string, unknown>> {
  const websites = await db.select().from(websitesTable);
  const connections = await db.select().from(connectionsTable);

  const totalClicks = websites.reduce((s, w) => s + w.clicks7d, 0);
  const totalImpressions = websites.reduce((s, w) => s + w.impressions7d, 0);
  const avgCtr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
  const avgPosition =
    websites.length > 0
      ? websites.reduce((s, w) => s + num(w.avgPosition7d), 0) / websites.length
      : 0;

  const byClicksChange = [...websites].sort(
    (a, b) => num(b.clicksChange) - num(a.clicksChange),
  );
  const gainers = byClicksChange.slice(0, 10).map((w) => ({
    domain: w.domain,
    clicks7d: w.clicks7d,
    clicksChangePct: Math.round(num(w.clicksChange)),
    impressionsChangePct: Math.round(num(w.impressionsChange)),
  }));
  const losers = byClicksChange
    .slice(-10)
    .reverse()
    .map((w) => ({
      domain: w.domain,
      clicks7d: w.clicks7d,
      clicksChangePct: Math.round(num(w.clicksChange)),
      impressionsChangePct: Math.round(num(w.impressionsChange)),
    }));

  // Gap candidates: high impressions, low CTR.
  const gapCandidates = [...websites]
    .filter((w) => w.impressions7d > 100 && num(w.ctr7d) < 0.02)
    .sort((a, b) => b.impressions7d - a.impressions7d)
    .slice(0, 10)
    .map((w) => ({
      domain: w.domain,
      impressions7d: w.impressions7d,
      ctrPct: +(num(w.ctr7d) * 100).toFixed(2),
      avgPosition: +num(w.avgPosition7d).toFixed(1),
    }));

  // Striking distance: position 5-15.
  const strikingDistance = [...websites]
    .filter((w) => num(w.avgPosition7d) >= 5 && num(w.avgPosition7d) <= 15)
    .sort((a, b) => num(a.avgPosition7d) - num(b.avgPosition7d))
    .slice(0, 10)
    .map((w) => ({
      domain: w.domain,
      avgPosition: +num(w.avgPosition7d).toFixed(1),
      impressions7d: w.impressions7d,
    }));

  // Cross-site rising query themes.
  const rising = await db
    .select()
    .from(websiteTopQueriesTable)
    .where(eq(websiteTopQueriesTable.trend, "rising"))
    .limit(500);
  const themeCounts = new Map<string, number>();
  for (const q of rising) {
    for (const token of q.query.toLowerCase().split(/\s+/)) {
      if (token.length < 4) continue;
      themeCounts.set(token, (themeCounts.get(token) ?? 0) + 1);
    }
  }
  const risingThemes = [...themeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([theme, count]) => ({ theme, sitesRising: count }));

  const recentAlerts = await recentAlertsForContext();
  const attribution = await buildAttributionContext();
  const changeLog = await buildAnnotationContext();

  return {
    portfolio: {
      totalWebsites: websites.length,
      activeConnections: connections.filter((c) => c.status === "connected").length,
      totalClicks7d: totalClicks,
      totalImpressions7d: totalImpressions,
      avgCtrPct: +avgCtr.toFixed(2),
      avgPosition: +avgPosition.toFixed(1),
    },
    topGainers: gainers,
    topLosers: losers,
    gapCandidates,
    strikingDistance,
    risingThemes,
    recentAlerts,
    ...(attribution ? { socialAttribution: attribution } : {}),
    ...(changeLog.length > 0 ? { changeLog } : {}),
  };
}

async function buildSiteContext(
  websiteId: number,
): Promise<{ context: Record<string, unknown>; contextSummary: AiRunContextSummary } | null> {
  const website = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, websiteId),
  });
  if (!website) return null;

  const topQueries = await db
    .select()
    .from(websiteTopQueriesTable)
    .where(eq(websiteTopQueriesTable.websiteId, websiteId))
    .orderBy(desc(websiteTopQueriesTable.clicks))
    .limit(20);

  const daily = await db
    .select()
    .from(websiteDailyMetricsTable)
    .where(eq(websiteDailyMetricsTable.websiteId, websiteId))
    .orderBy(desc(websiteDailyMetricsTable.date))
    .limit(28);

  const breakdowns = await db
    .select()
    .from(websiteBreakdownsTable)
    .where(eq(websiteBreakdownsTable.websiteId, websiteId));

  const competitors = await buildCompetitorContext(websiteId);
  const recentAlerts = await recentAlertsForContext(websiteId);
  const technical = await buildTechnicalContext(websiteId);
  const aiVisibility = await buildAiVisibilityContext(websiteId);
  const changeLog = await buildAnnotationContext(websiteId);
  const { strategy, summary: contextSummary } = await buildStrategyContext(
    websiteId,
    website.strategyNotes,
  );

  const firstHalf = daily.slice(14);
  const secondHalf = daily.slice(0, 14);
  const sum = (rows: typeof daily, key: "clicks" | "impressions") =>
    rows.reduce((s, r) => s + (r[key] ?? 0), 0);

  const context = {
    site: {
      domain: website.domain,
      healthScore: website.healthScore,
      dataStatus: website.dataStatus,
      clicks7d: website.clicks7d,
      impressions7d: website.impressions7d,
      ctrPct: +(num(website.ctr7d) * 100).toFixed(2),
      avgPosition: +num(website.avgPosition7d).toFixed(1),
      clicksChangePct: Math.round(num(website.clicksChange)),
      impressionsChangePct: Math.round(num(website.impressionsChange)),
    },
    trend28d: {
      recent14dClicks: sum(secondHalf, "clicks"),
      prior14dClicks: sum(firstHalf, "clicks"),
      recent14dImpressions: sum(secondHalf, "impressions"),
      prior14dImpressions: sum(firstHalf, "impressions"),
    },
    topQueries: topQueries.map((q) => ({
      query: q.query,
      clicks: q.clicks,
      impressions: q.impressions,
      ctrPct: +(num(q.ctr) * 100).toFixed(2),
      position: +num(q.position).toFixed(1),
      trend: q.trend,
    })),
    trafficBreakdowns: breakdowns.map((b) => ({
      dimension: b.dimension,
      label: b.label,
      clicks: b.clicks ?? null,
      sessions: b.sessions ?? null,
      percentage: b.percentage != null ? Number(b.percentage) : null,
    })),
    competitors,
    recentAlerts,
    technical,
    aiVisibility,
    ...(changeLog.length > 0 ? { changeLog } : {}),
    ...(strategy ? { strategy } : {}),
  };
  return { context, contextSummary };
}

// Strategy Notes context: completed tasks, focus keywords, declined
// recommendations, and the team's free-form analysis notes — fed into every
// AI generation for the asset so insights respect decisions already made.
async function buildStrategyContext(
  websiteId: number,
  teamNotes: string | null,
): Promise<{ strategy: Record<string, unknown> | null; summary: AiRunContextSummary }> {
  const [focusKeywords, declines, completions, competitorNotes] = await Promise.all([
    listPageFocusKeywords(websiteId),
    listDeclines(websiteId),
    listStepCompletions(websiteId),
    listCompetitorNotes(websiteId),
  ]);
  return {
    strategy: buildStrategyContextFromData(teamNotes, focusKeywords, declines, completions, competitorNotes),
    summary: buildContextSummaryFromData(teamNotes, focusKeywords, declines, completions),
  };
}

export function buildContextSummaryFromData(
  teamNotes: string | null,
  focusKeywords: Awaited<ReturnType<typeof listPageFocusKeywords>>,
  declines: Awaited<ReturnType<typeof listDeclines>>,
  completions: Awaited<ReturnType<typeof listStepCompletions>>,
): AiRunContextSummary {
  return {
    focusKeywords: Math.min(focusKeywords.length, STRATEGY_LIMITS.maxFocusKeywords),
    declinedPlays: Math.min(declines.length, STRATEGY_LIMITS.maxDeclines),
    completedSteps: Math.min(completions.length, STRATEGY_LIMITS.maxCompletions),
    hasStrategyNotes: (teamNotes?.trim() ?? "") !== "",
  };
}
export function buildStrategyContextFromData(
  teamNotes: string | null,
  focusKeywords: Awaited<ReturnType<typeof listPageFocusKeywords>>,
  declines: Awaited<ReturnType<typeof listDeclines>>,
  completions: Awaited<ReturnType<typeof listStepCompletions>>,
  competitorNotes: Awaited<ReturnType<typeof listCompetitorNotes>> = [],
): Record<string, unknown> | null {
  const notes = teamNotes?.trim() || null;
  if (
    !notes &&
    focusKeywords.length === 0 &&
    declines.length === 0 &&
    completions.length === 0 &&
    competitorNotes.length === 0
  ) {
    return null;
  }
  return {
    ...(notes ? { teamNotes: notes.slice(0, STRATEGY_LIMITS.maxNotesChars) } : {}),
    focusKeywords: focusKeywords.slice(0, STRATEGY_LIMITS.maxFocusKeywords).map((f) => ({
      url: f.url.slice(0, STRATEGY_LIMITS.focusUrlChars),
      focusKeyword: f.focusKeyword.slice(0, STRATEGY_LIMITS.focusKeywordChars),
    })),
    declinedRecommendations: declines.slice(0, STRATEGY_LIMITS.maxDeclines).map((d) => ({
      keyword: d.keyword.slice(0, STRATEGY_LIMITS.declineKeywordChars),
      declinedPlay: (d.suggestedTitle ?? d.targetPageUrl ?? "general recommendation").slice(
        0,
        STRATEGY_LIMITS.declinePlayChars,
      ),
      reason: d.reason.replace(/\n/g, " ").slice(0, STRATEGY_LIMITS.declineReasonChars),
      date: d.declinedAt.toISOString().slice(0, 10),
    })),
    completedWork: completions.slice(0, STRATEGY_LIMITS.maxCompletions).map((c) => ({
      keyword: c.keyword.slice(0, STRATEGY_LIMITS.completionKeywordChars),
      step: c.stepText.replace(/\n/g, " ").slice(0, STRATEGY_LIMITS.completionStepChars),
      actionType: c.actionType ?? "update",
      date: c.completedAt.toISOString().slice(0, 10),
    })),
    ...(competitorNotes.length > 0
      ? {
          competitorNotes: competitorNotes.slice(0, STRATEGY_LIMITS.maxCompetitorNotes).map((n) => ({
            domain: n.domain.slice(0, STRATEGY_LIMITS.competitorDomainChars),
            ...(n.label
              ? { label: n.label.slice(0, STRATEGY_LIMITS.competitorLabelChars) }
              : {}),
            ...(n.notes
              ? { notes: n.notes.replace(/\s+/g, " ").slice(0, STRATEGY_LIMITS.competitorNoteChars) }
              : {}),
            ...(n.instructions
              ? { instructions: n.instructions.replace(/\s+/g, " ").slice(0, STRATEGY_LIMITS.competitorNoteChars) }
              : {}),
          })),
        }
      : {}),
  };
}

// ─── Claude call + parsing ──────────────────────────────────────────────────

type RawInsight = {
  category: string;
  title: string;
  summary: string;
  priority: string;
  expectedImpact?: string;
  actionPlan?: Array<{ step?: string; detail?: string; expectedImpact?: string }>;
};

export function buildPrompt(scope: Scope, context: Record<string, unknown>): string {
  const focus =
    scope === "portfolio"
      ? "the entire portfolio of websites, looking for cross-site patterns, trends, and the highest-leverage opportunities across all properties"
      : "this single website";

  return `You are a senior SEO and digital-marketing analyst for Tigon Golf Carts, which operates a large portfolio of golf-cart dealership and content websites. Analyze the aggregated performance data below for ${focus}.

Produce specific, actionable insights across these five categories:
- "working": queries/pages/channels gaining traction and driving growth
- "declining": lost rankings or traffic drops, with likely causes
- "gap": demand we are not capturing (high impressions but low clicks, topics with demand but no content, sites underperforming peers)
- "quick_win": low-effort, high-impact fixes (striking-distance keywords, CTR/title fixes, internal linking)
- "trend": rising themes${scope === "portfolio" ? " across the portfolio" : " for this site"}

${scope === "site" ? `When the data includes a "competitors" object, weigh share-of-voice standing and any keywords where a named competitor overtook us recently — treat losses as "declining" insights and contested keywords where we trail as "gap" or "quick_win" opportunities.\n\n` : ""}${scope === "site" ? `When the data includes a "technical" object (Core Web Vitals, crawl findings by severity, and structured-data errors), treat failing Core Web Vitals and critical/high crawl findings as "declining" insights with concrete remediation, and structured-data errors as "quick_win" opportunities to restore rich-result eligibility. Reference the specific pages provided.\n\n` : ""}${scope === "site" ? `When the data includes an "aiVisibility" object (AI assistant crawler activity, AI Overview citation rate, blocked AI bots, llms.txt status), treat "invisibleToAi" or any "blockedAiBots" as high-priority "declining" insights (the site is being excluded from AI answers); treat a missing llms.txt or low aiOverviewCitationRatePct as "quick_win"/"gap" opportunities to improve AI discoverability. Do not invent bots or numbers beyond what is provided.\n\n` : ""}${`When the data includes a "changeLog" array (timeline annotations from the last ~30 days — manual events like redesigns, migrations, content pushes, and campaigns, plus auto-logged Google algorithm updates, new-site discoveries, and connection changes), correlate it with traffic shifts: if a decline or gain lines up in time with a logged event (especially an algorithm update or a site change), name that event as the likely cause in the relevant "declining"/"working" insight. Do not invent events beyond those provided.\n\n`}${scope === "portfolio" ? `When the data includes a "socialAttribution" object (UTM-attributed sessions/conversions/revenue from published social posts over the last 30 days, broken down by platform and top posts), use it to recommend reallocating publishing effort toward the platforms with the highest conversion rate and revenue-per-post: flag underperforming channels as "declining"/"gap" and high-ROI channels or post formats as "working"/"quick_win". Compare platform conversion rates directly (e.g. if one platform converts several times better than another). Do not invent platforms or numbers beyond what is provided.\n\n` : ""}${scope === "site" ? `When the data includes a "strategy" object (the team's Strategy Notes: free-form "teamNotes" analysis context, "focusKeywords" locked to specific pages, "declinedRecommendations" the team rejected with reasons, and "completedWork" already executed), treat it as authoritative constraints: never recommend changing a page's primary topic away from its locked focus keyword, never repeat a declined play (take a different angle that respects the stated reason), never re-recommend a completed step (recommend the next move that builds on it), and align all insights with the teamNotes. When the strategy object includes "competitorNotes" (the team's notes and instructions about specific competitors), use them to tailor any competitor-related insight to that competitor — treat those notes as authoritative context and constraints. \n\n` : ""}When the data includes a "recentAlerts" array (unresolved critical/high alerts from the last 14 days — anomalies, traffic drops, uptime/SSL, connection or merchant issues), factor them in: surface the underlying problems as "declining" insights and include concrete remediation in the action plans. Do not invent alerts beyond what is provided.

For each insight, write a concrete title, a 1-2 sentence summary grounded in the numbers provided, a priority ("high" | "medium" | "low"), an expectedImpact statement, and an actionPlan: an ordered list of concrete steps. Each step has: "step" (short imperative), "detail" (how to do it), and "expectedImpact" (what it should achieve).

Respond with ONLY a JSON object, no markdown fences, of the exact shape:
{
  "insights": [
    {
      "category": "working|declining|gap|quick_win|trend",
      "title": "string",
      "summary": "string",
      "priority": "high|medium|low",
      "expectedImpact": "string",
      "actionPlan": [ { "step": "string", "detail": "string", "expectedImpact": "string" } ]
    }
  ]
}

Aim for 5-8 insights total, covering as many categories as the data supports. Ground every claim in the data; do not invent metrics.

DATA:
${JSON.stringify(context)}`;
}

function parseInsights(text: string): RawInsight[] {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error("No JSON object found in model response");
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { insights?: RawInsight[] };
  if (!Array.isArray(parsed.insights)) {
    throw new Error("Model response missing insights array");
  }
  return parsed.insights;
}

function normalizeCategory(c: string): Category {
  const v = c.toLowerCase().replace(/[\s-]/g, "_");
  return (CATEGORIES as readonly string[]).includes(v) ? (v as Category) : "working";
}
function normalizePriority(p: string): Priority {
  const v = (p ?? "").toLowerCase();
  return (PRIORITIES as readonly string[]).includes(v) ? (v as Priority) : "medium";
}
function normalizeActionPlan(plan: RawInsight["actionPlan"]): AiActionStep[] {
  if (!Array.isArray(plan)) return [];
  return plan
    .filter((s) => s && (s.step || s.detail))
    .map((s) => ({
      step: String(s.step ?? "").slice(0, 300),
      detail: String(s.detail ?? "").slice(0, 1000),
      expectedImpact: String(s.expectedImpact ?? "").slice(0, 500),
    }));
}

// ─── Public API ─────────────────────────────────────────────────────────────

export type GenerateResult = {
  insights: AiInsight[];
  run: typeof aiRunsTable.$inferSelect | null;
  cached: boolean;
};

async function loadInsightsWithDomains(rows: AiInsight[]): Promise<(AiInsight & { websiteDomain: string | null })[]> {
  const ids = [...new Set(rows.map((r) => r.websiteId).filter((v): v is number => v != null))];
  const domainMap = new Map<number, string>();
  if (ids.length > 0) {
    const sites = await db.select().from(websitesTable).where(inArray(websitesTable.id, ids));
    for (const s of sites) domainMap.set(s.id, s.domain);
  }
  return rows.map((r) => ({
    ...r,
    websiteDomain: r.websiteId != null ? (domainMap.get(r.websiteId) ?? null) : null,
  }));
}

export async function listInsights(
  scope: Scope,
  websiteId: number | null,
  statusFilter: string,
): Promise<(AiInsight & { websiteDomain: string | null })[]> {
  const conds = [eq(aiInsightsTable.scope, scope)];
  conds.push(websiteId != null ? eq(aiInsightsTable.websiteId, websiteId) : isNull(aiInsightsTable.websiteId));

  if (statusFilter === "active") {
    conds.push(inArray(aiInsightsTable.status, ["new", "snoozed"]));
  } else if (statusFilter !== "all") {
    conds.push(eq(aiInsightsTable.status, statusFilter as AiInsight["status"]));
  }

  const rows = await db
    .select()
    .from(aiInsightsTable)
    .where(and(...conds))
    .orderBy(desc(aiInsightsTable.createdAt));
  return loadInsightsWithDomains(rows);
}

export async function generateInsights(
  scope: Scope,
  websiteId: number | null,
  triggeredBy: string,
  force: boolean,
): Promise<GenerateResult> {
  // Cache check.
  const since = new Date(Date.now() - CACHE_HOURS * 60 * 60 * 1000);
  const recentRunConds = [eq(aiRunsTable.scope, scope), gte(aiRunsTable.createdAt, since)];
  recentRunConds.push(
    websiteId != null ? eq(aiRunsTable.websiteId, websiteId) : isNull(aiRunsTable.websiteId),
  );
  const recentRun = await db.query.aiRunsTable.findFirst({
    where: and(...recentRunConds),
    orderBy: desc(aiRunsTable.createdAt),
  });

  if (recentRun && !force) {
    const existing = await listInsights(scope, websiteId, "active");
    return { insights: existing, run: recentRun, cached: true };
  }

  // Cost control: serialize live generations per scope/website.
  const lockKey = `${scope}:${websiteId ?? "portfolio"}`;
  if (insightsInFlight.has(lockKey)) {
    throw new GenerationInProgressError();
  }
  insightsInFlight.add(lockKey);

  try {
    let context: Record<string, unknown>;
    // What the AI knew for this run. Portfolio runs don't include strategy
    // context, so their summary honestly records zero strategy inputs.
    let contextSummary: AiRunContextSummary = {
      focusKeywords: 0,
      declinedPlays: 0,
      completedSteps: 0,
      hasStrategyNotes: false,
    };
    if (scope === "portfolio") {
      context = await buildPortfolioContext();
    } else {
      const built = await buildSiteContext(websiteId!);
      if (!built) {
        throw new Error("Website not found");
      }
      context = built.context;
      contextSummary = built.contextSummary;
    }

    const prompt = buildPrompt(scope, context) + "\nASSIGNED SKILLS (preserve required JSON output schema):\n" +
      (await assignedSkillInstructions("ai", "insights")).content;
    const message = await anthropic.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      messages: [{ role: "user", content: prompt }],
    });

    const block = message.content[0];
    const text = block && block.type === "text" ? block.text : "";
    const raw = parseInsights(text);

    const inputTokens = message.usage?.input_tokens ?? 0;
    const outputTokens = message.usage?.output_tokens ?? 0;
    const costUsd = estimateCostUsd(inputTokens, outputTokens);

    // Record the run.
    const [run] = await db
      .insert(aiRunsTable)
      .values({
        scope,
        websiteId: websiteId ?? null,
        model: MODEL,
        inputTokens,
        outputTokens,
        costUsd: costUsd.toFixed(6),
        insightCount: raw.length,
        triggeredBy,
        // Transparency: record what strategy context the AI saw for this run.
        contextSummary,
      })
      .returning();

    // Replace stale "new" insights for this scope; preserve acted-upon ones.
    const delConds = [eq(aiInsightsTable.scope, scope), eq(aiInsightsTable.status, "new")];
    delConds.push(
      websiteId != null ? eq(aiInsightsTable.websiteId, websiteId) : isNull(aiInsightsTable.websiteId),
    );
    await db.delete(aiInsightsTable).where(and(...delConds));

    const toInsert = raw.map((r) => ({
      scope,
      websiteId: websiteId ?? null,
      category: normalizeCategory(r.category),
      title: String(r.title ?? "Untitled insight").slice(0, 300),
      summary: String(r.summary ?? "").slice(0, 2000),
      priority: normalizePriority(r.priority),
      expectedImpact: r.expectedImpact ? String(r.expectedImpact).slice(0, 500) : null,
      actionPlan: normalizeActionPlan(r.actionPlan),
      status: "new" as const,
      runId: run.id,
    }));

    let inserted: AiInsight[] = [];
    if (toInsert.length > 0) {
      inserted = await db.insert(aiInsightsTable).values(toInsert).returning();
    }

    logger.info(
      { scope, websiteId, inputTokens, outputTokens, costUsd, insightCount: inserted.length },
      "AI insights generated",
    );

    const withDomains = await loadInsightsWithDomains(inserted);
    return { insights: withDomains, run, cached: false };
  } finally {
    insightsInFlight.delete(lockKey);
  }
}

export async function generateDigest(triggeredBy: string): Promise<typeof aiDigestsTable.$inferSelect> {
  // Cost control: only one digest generation at a time.
  if (digestInFlight) {
    throw new GenerationInProgressError("A digest generation is already in progress");
  }
  digestInFlight = true;
  try {
  // Pull active insights across the whole portfolio and all sites.
  const active = await db
    .select()
    .from(aiInsightsTable)
    .where(inArray(aiInsightsTable.status, ["new", "snoozed"]))
    .orderBy(desc(aiInsightsTable.createdAt));

  const withDomains = await loadInsightsWithDomains(active);

  const priorityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const ranked = [...withDomains].sort(
    (a, b) => (priorityRank[a.priority] ?? 3) - (priorityRank[b.priority] ?? 3),
  );
  const top = ranked.slice(0, 10);

  const topActions = top.map((i) => ({
    title: i.title,
    websiteId: i.websiteId,
    domain: i.websiteDomain,
    priority: i.priority,
    expectedImpact: i.expectedImpact ?? "",
  }));

  // Compose an executive summary via Claude (single, cheap call).
  let summary =
    "Weekly portfolio digest. Top recommended actions ranked by expected impact are listed below.";
  try {
    if (top.length > 0) {
      const message = await anthropic.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        messages: [
          {
            role: "user",
            content: `You are writing the Monday-morning executive digest for Tigon Golf Carts' marketing team. Based on these top recommended actions, write a concise 3-4 sentence executive summary highlighting the most important themes and where to focus this week. Respond with plain prose only, no markdown.\n\nTOP ACTIONS:\n${JSON.stringify(topActions)}`,
          },
        ],
      });
      const block = message.content[0];
      if (block && block.type === "text" && block.text.trim()) {
        summary = block.text.trim();
      }
      const inputTokens = message.usage?.input_tokens ?? 0;
      const outputTokens = message.usage?.output_tokens ?? 0;
      await db.insert(aiRunsTable).values({
        scope: "portfolio",
        websiteId: null,
        model: MODEL,
        inputTokens,
        outputTokens,
        costUsd: estimateCostUsd(inputTokens, outputTokens).toFixed(6),
        insightCount: 0,
        triggeredBy: `${triggeredBy}:digest`,
      });
    }
  } catch (err) {
    logger.error({ err }, "Failed to compose digest summary; using fallback");
  }

  // Week-of = most recent Monday (UTC).
  const now = new Date();
  const day = now.getUTCDay();
  const diff = (day + 6) % 7;
  const weekOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diff));

  const [digest] = await db
    .insert(aiDigestsTable)
    .values({ weekOf, summary, topActions })
    .returning();
  logger.info({ weekOf, actions: topActions.length }, "AI weekly digest generated");
  return digest;
  } finally {
    digestInFlight = false;
  }
}

const PLATFORM_GUIDANCE: Record<string, string> = {
  meta: "Facebook/Instagram: warm and visual, 1-3 short sentences, 2-4 relevant hashtags, may use an emoji.",
  x: "X (Twitter): punchy, under 280 characters, at most 1-2 hashtags, no fluff.",
  linkedin: "LinkedIn: professional and value-driven, 2-4 sentences, no more than 3 hashtags.",
  youtube: "YouTube: a compelling video description, 2-3 sentences plus a clear call to action.",
  google: "Google Business: concise, locally-oriented update with a call to action.",
};

export type CopyVariation = { platform: string; content: string };

export async function generateCopyVariations(
  topic: string,
  platforms: string[],
  tone: string | null | undefined,
  triggeredBy: string,
): Promise<CopyVariation[]> {
  const uniquePlatforms = Array.from(new Set(platforms));
  const guidance = uniquePlatforms
    .map((p) => `- ${p}: ${PLATFORM_GUIDANCE[p] ?? "general social media best practices."}`)
    .join("\n");

  const prompt = `You are a social media copywriter for Tigon Golf Carts, a premium golf cart brand. Write one post variation tailored to each requested platform about the following topic.\n\nTOPIC: ${topic}\nTONE: ${tone && tone.trim() ? tone : "friendly and on-brand"}\n\nPLATFORM GUIDELINES:\n${guidance}\n\nRespond ONLY with a JSON array (no markdown fences) of objects shaped {"platform": string, "content": string}, one per requested platform, using exactly these platform keys: ${uniquePlatforms.join(", ")}.`;

  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{ role: "user", content: prompt }],
  });

  const block = message.content[0];
  const text = block && block.type === "text" ? block.text : "";

  let variations: CopyVariation[] = [];
  try {
    const cleaned = text.replace(/```json\s*|```/g, "").trim();
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    const json = start !== -1 && end !== -1 ? cleaned.slice(start, end + 1) : cleaned;
    const parsed = JSON.parse(json) as Array<{ platform?: unknown; content?: unknown }>;
    variations = parsed
      .filter((v) => typeof v.platform === "string" && typeof v.content === "string")
      .map((v) => ({ platform: String(v.platform), content: String(v.content) }));
  } catch (err) {
    logger.error({ err, text }, "Failed to parse AI copy variations");
  }

  // Ensure every requested platform has a variation.
  for (const p of uniquePlatforms) {
    if (!variations.some((v) => v.platform === p)) {
      variations.push({ platform: p, content: topic });
    }
  }

  const inputTokens = message.usage?.input_tokens ?? 0;
  const outputTokens = message.usage?.output_tokens ?? 0;
  const costUsd = estimateCostUsd(inputTokens, outputTokens);

  await db.insert(aiRunsTable).values({
    scope: "portfolio",
    websiteId: null,
    model: MODEL,
    inputTokens,
    outputTokens,
    costUsd: costUsd.toFixed(6),
    insightCount: variations.length,
    triggeredBy: `${triggeredBy}:assist`,
  });

  logger.info(
    { platforms: uniquePlatforms, inputTokens, outputTokens, costUsd },
    "AI copy variations generated",
  );

  return variations;
}
