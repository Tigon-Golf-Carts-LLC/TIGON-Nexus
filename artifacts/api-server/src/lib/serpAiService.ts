import {
  db,
  websitesTable,
  serpRecommendationsTable,
  aiRunsTable,
  type AiActionStep,
  type SerpRecommendation,
} from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { assignedSkillInstructions } from "./nexusSkills";
import { logger } from "./logger";
import { getKeywordRankings } from "./serpService";
import { listWebsitePages } from "./sitemapService";
import {
  getFocusKeywordsMap,
  listDeclines,
  listStepCompletions,
  listCompetitorNotes,
} from "./serpStrategyService";
import { GenerationInProgressError, estimateCostUsd } from "./aiService";
import { STRATEGY_LIMITS } from "./strategyLimits";

const MODEL = "claude-sonnet-4-6";
// Detailed action plans for up to MAX_KEYWORDS recommendations overflow an 8K
// budget and truncate the JSON mid-array; give the model room to finish.
const MAX_TOKENS = 16000;
// Don't re-call Claude for the same site within this many hours.
const CACHE_HOURS = 6;
// Keep token cost bounded: only send the most contested keywords to the model.
const MAX_KEYWORDS = 40;
// Cap how many crawled pages we feed the model as the page inventory.
const MAX_PAGES_IN_CONTEXT = 120;

const PRIORITIES = ["high", "medium", "low"] as const;
type Priority = (typeof PRIORITIES)[number];

// Cost control: serialize live generations per website so concurrent requests
// don't stampede the LLM.
const inFlight = new Set<number>();

export class NoSerpDataError extends Error {
  constructor(
    message = "No SERP ranking data yet. Run a scan first, then generate recommendations.",
  ) {
    super(message);
    this.name = "NoSerpDataError";
  }
}

type SerpScope = "serp_site";

// ── Context aggregation ──────────────────────────────────────────────────────
type KeywordContext = {
  keyword: string;
  ourPosition: number | null;
  bestCompetitor: { domain: string; position: number } | null;
  competitors: { domain: string; position: number | null }[];
  serpFeatures: { feature: string; owner: string | null }[];
};

type PageContext = { url: string; title: string | null };

// Compact one-line-per-keyword index covering the FULL tracked landscape (not
// just the detailed top-N) so the model can do gap/cluster analysis cheaply.
type KeywordIndexEntry = {
  keyword: string;
  ourPosition: number | null;
  bestCompetitorPosition: number | null;
};

// Lightweight snapshot of the current recommendation batch, replayed to the
// model so a regenerate produces genuinely NEW plays instead of the same ones.
type PreviousRec = {
  keyword: string;
  recommendationType: string;
  targetPageUrl: string | null;
  play: string;
};

async function buildSerpContext(
  websiteId: number,
): Promise<{
  domain: string;
  keywords: KeywordContext[];
  keywordIndex: KeywordIndexEntry[];
  ctxByKeyword: Map<
    string,
    { ourPosition: number | null; bestCompetitor: { domain: string; position: number } | null }
  >;
  previousRecs: PreviousRec[];
  pages: PageContext[];
  keywordIdByText: Map<string, number>;
  focusKeywords: Map<string, string>;
  declines: Awaited<ReturnType<typeof listDeclines>>;
  completions: Awaited<ReturnType<typeof listStepCompletions>>;
  strategyNotes: string | null;
  competitorNotes: Awaited<ReturnType<typeof listCompetitorNotes>>;
} | null> {
  const rankings = await getKeywordRankings(websiteId);
  if (!rankings || rankings.rows.length === 0) return null;

  const keywordIdByText = new Map<string, number>();

  // Prioritize keywords where we trail or are unranked — those are where AI
  // recommendations add the most value. Rank by gap (worst first), then by our
  // absolute position (worst first).
  const ranked = [...rankings.rows].sort((a, b) => {
    const ga = a.gapToBestCompetitor ?? -Infinity;
    const gb = b.gapToBestCompetitor ?? -Infinity;
    if (gb !== ga) return gb - ga;
    const pa = a.ourPosition ?? 999;
    const pb = b.ourPosition ?? 999;
    return pb - pa;
  });

  // Every tracked keyword is addressable by the model (id + position context),
  // even those outside the detailed top-N slice.
  const ctxByKeyword = new Map<
    string,
    { ourPosition: number | null; bestCompetitor: { domain: string; position: number } | null }
  >();
  for (const r of rankings.rows) {
    keywordIdByText.set(r.keyword, r.keywordId);
    ctxByKeyword.set(r.keyword, {
      ourPosition: r.ourPosition,
      bestCompetitor: r.bestCompetitor
        ? { domain: r.bestCompetitor.domain, position: r.bestCompetitor.position }
        : null,
    });
  }

  const keywordIndex: KeywordIndexEntry[] = ranked
    .slice(0, STRATEGY_LIMITS.maxKeywordIndex)
    .map((r) => ({
      // Keep the keyword text EXACT (no truncation) — the model echoes it back
      // and the insert filter matches it verbatim against ctxByKeyword.
      keyword: r.keyword,
      ourPosition: r.ourPosition,
      bestCompetitorPosition: r.bestCompetitor?.position ?? null,
    }));

  const keywords: KeywordContext[] = ranked.slice(0, MAX_KEYWORDS).map((r) => {
    return {
      keyword: r.keyword,
      ourPosition: r.ourPosition,
      bestCompetitor: r.bestCompetitor
        ? { domain: r.bestCompetitor.domain, position: r.bestCompetitor.position }
        : null,
      competitors: rankings.entities
        .filter((e) => !e.isUs)
        .map((e) => ({ domain: e.domain, position: r.positions[e.domain] ?? null })),
      serpFeatures: Object.entries(r.features)
        .filter(([, owner]) => owner != null)
        .map(([feature, owner]) => ({ feature, owner })),
    };
  });

  const crawledPages = await listWebsitePages(websiteId);
  const pages: PageContext[] = crawledPages
    .slice(0, MAX_PAGES_IN_CONTEXT)
    .map((p) => ({ url: p.url, title: p.title }));

  const [focusKeywords, declines, completions, website, competitorNotes, existingRecs] =
    await Promise.all([
      getFocusKeywordsMap(websiteId),
      listDeclines(websiteId),
      listStepCompletions(websiteId),
      db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) }),
      listCompetitorNotes(websiteId),
      listSerpRecommendations(websiteId),
    ]);

  const previousRecs: PreviousRec[] = existingRecs
    .slice(0, STRATEGY_LIMITS.maxPreviousRecs)
    .map((r) => ({
      keyword: r.keyword.slice(0, 120),
      recommendationType: r.recommendationType,
      targetPageUrl: r.targetPageUrl ?? null,
      play: (r.suggestedTitle ?? r.summary ?? "")
        .replace(/\s+/g, " ")
        .slice(0, STRATEGY_LIMITS.previousRecPlayChars),
    }));

  return {
    domain: rankings.domain,
    keywords,
    keywordIndex,
    ctxByKeyword,
    previousRecs,
    pages,
    keywordIdByText,
    focusKeywords,
    declines,
    completions,
    strategyNotes: website?.strategyNotes?.trim() || null,
    competitorNotes,
  };
}

// ── Prompt + parsing ─────────────────────────────────────────────────────────
type RawRecommendation = {
  keyword: string;
  priority?: string;
  summary?: string;
  targetPageUrl?: string;
  suggestedTitle?: string;
  recommendationType?: string;
  actionPlan?: Array<{
    step?: string;
    detail?: string;
    expectedImpact?: string;
    actionType?: string;
  }>;
};

type ParsedAiResponse = {
  rankings: RawRecommendation[];
  snippets: RawRecommendation[];
  aiOverviews: RawRecommendation[];
};

// Every action-plan step must surface as either CREATE (produces a brand-new
// page/asset) or UPDATE (modifies an existing one). The model is asked to set
// `actionType` explicitly; this resolves it, falling back to a text heuristic so
// legacy rows (generated before actionType existed) still render a clear label.
export function resolveActionType(step: {
  step?: string | null;
  actionType?: string | null;
}): "create" | "update" {
  const explicit = (step.actionType ?? "").toLowerCase();
  if (explicit === "create" || explicit === "update") return explicit;
  const text = (step.step ?? "").toLowerCase();
  if (/\b(create|launch|develop|produce|publish)\b/.test(text)) return "create";
  if (
    /\b(build|write)\b/.test(text) &&
    /\b(page|landing page|site|website|article|post|guide|resource|blog)\b/.test(text)
  ) {
    return "create";
  }
  return "update";
}

export function buildPrompt(
  domain: string,
  keywords: KeywordContext[],
  keywordIndex: KeywordIndexEntry[],
  previousRecs: PreviousRec[],
  pages: PageContext[],
  focusKeywords: Map<string, string>,
  declines: Awaited<ReturnType<typeof listDeclines>>,
  completions: Awaited<ReturnType<typeof listStepCompletions>>,
  strategyNotes: string | null,
  competitorNotes: Awaited<ReturnType<typeof listCompetitorNotes>>,
): string {
  const keywordIndexBlock =
    keywordIndex.length > keywords.length
      ? `\n\nFULL KEYWORD INDEX — COMPLETE TRACKED LANDSCAPE: Beyond the detailed SERP data below, here is the COMPLETE list of tracked keywords for this site with our current position and the best competitor's position (null = not ranking in the top 100). Use this full landscape for gap and cluster analysis: keywords where our position is null and a competitor ranks are pages we likely NEED TO BUILD. You may target ANY keyword from this index in your recommendations (set "keyword" to it exactly as written), not only the detailed ones:\n${JSON.stringify(keywordIndex)}`
      : "";

  const previousRecsBlock =
    previousRecs.length > 0
      ? `\n\nPREVIOUS RECOMMENDATION BATCH — DO NOT REPEAT: The team has already seen the following recommendations. This regeneration MUST deliver fresh value: do NOT reproduce the same play for the same keyword. For each keyword below, either (a) skip it in favor of other keywords from the FULL KEYWORD INDEX that were not covered last time, or (b) propose a MATERIALLY DIFFERENT play (different target page, different tactic, different SERP feature). A batch that substantially repeats these will be rejected:\n${previousRecs.map((p) => `  [${p.recommendationType}] "${p.keyword}" — prior play: ${p.play}`).join("\n")}`
      : "";

  const pageInventoryBlock =
    pages.length > 0
      ? `\n\nPAGE INVENTORY: Below is the list of existing pages on "${domain}" (crawled from its sitemap), each with its URL and current page title. For EACH recommendation you must pick the single MOST relevant EXISTING page from this inventory as the page to update for that keyword — set "targetPageUrl" to that exact URL (copied verbatim from the inventory, never invented). Also set "suggestedTitle" to an improved, SEO-optimized <title> for that page targeting the keyword. If, and only if, no existing page is a reasonable match for a keyword, set "targetPageUrl" to null and use "suggestedTitle" to propose the title for a NEW page that should be created.

PAGES:
${JSON.stringify(pages)}`
      : "";

  const focusKeywordsBlock =
    focusKeywords.size > 0
      ? `\n\nFOCUS KEYWORDS — PAGE OWNERSHIP CONSTRAINTS: The following pages have a focus keyword locked by the team. You MUST NOT change the primary topic or title intent of these pages away from their locked focus keyword. For these pages, only recommend ADDING content (new sections, FAQ entries, structured data, internal links) that REINFORCES the locked focus keyword — not replacing the page's current focus:\n${[...focusKeywords.entries()].slice(0, STRATEGY_LIMITS.maxFocusKeywords).map(([url, kw]) => `  ${url.slice(0, STRATEGY_LIMITS.focusUrlChars)} → locked focus keyword: "${kw.slice(0, STRATEGY_LIMITS.focusKeywordChars)}"`).join("\n")}`
      : "";

  const declinesBlock =
    declines.length > 0
      ? `\n\nPREVIOUSLY DECLINED RECOMMENDATIONS — DO NOT REPEAT THESE PLAYS: The team declined the following approaches. For each keyword listed, you MUST produce a DIFFERENT strategy that avoids the declined approach and explicitly respects the stated reason. These keywords are still priorities — take a fresh angle:\n${declines.slice(0, STRATEGY_LIMITS.maxDeclines).map((d) => `  Keyword: "${d.keyword.slice(0, STRATEGY_LIMITS.declineKeywordChars)}" | Declined: ${(d.suggestedTitle ?? d.targetPageUrl ?? "general recommendation").slice(0, STRATEGY_LIMITS.declinePlayChars)} | Reason: ${d.reason.replace(/\n/g, " ").slice(0, STRATEGY_LIMITS.declineReasonChars)}`).join("\n")}`
      : "";

  const completionsBlock =
    completions.length > 0
      ? `\n\nCOMPLETED WORK LOG — DO NOT RE-RECOMMEND THESE STEPS: The team has already executed the following action steps. You MUST NOT recommend the same tactical execution again for these keywords. Instead, build on top of the completed work — recommend the NEXT move (e.g. if a page was created, recommend strengthening or promoting it; if a title was updated, recommend content depth or internal links):\n${completions.slice(0, STRATEGY_LIMITS.maxCompletions).map((c) => `  [${c.completedAt.toISOString().slice(0, 10)}] Keyword: "${c.keyword.slice(0, STRATEGY_LIMITS.completionKeywordChars)}" | Done (${c.actionType ?? "update"}): ${c.stepText.replace(/\n/g, " ").slice(0, STRATEGY_LIMITS.completionStepChars)}`).join("\n")}`
      : "";

  const strategyNotesBlock = strategyNotes
    ? `\n\nTEAM STRATEGY NOTES — ANALYSIS CONTEXT: The team maintains these free-form strategy notes for this site. Treat them as authoritative business context and constraints — align every recommendation with them:\n${strategyNotes.slice(0, STRATEGY_LIMITS.maxNotesChars)}`
    : "";

  const clean = (s: string) =>
    s.replace(/\s+/g, " ").trim().slice(0, STRATEGY_LIMITS.competitorNoteChars);
  const competitorNotesBlock =
    competitorNotes.length > 0
      ? `\n\nPER-COMPETITOR STRATEGY NOTES — COMPETITOR-SPECIFIC CONTEXT: The team keeps strategy notes about individual competitors. When a recommendation targets a keyword where one of these competitors ranks ahead of us, tailor the outranking play to that competitor using its notes and instructions below. Treat them as authoritative constraints and context:\n${competitorNotes
          .slice(0, STRATEGY_LIMITS.maxCompetitorNotes)
          .map((n) => {
            const label = n.label
              ? ` (${n.label.slice(0, STRATEGY_LIMITS.competitorLabelChars)})`
              : "";
            const parts = [
              n.notes ? `Notes: ${clean(n.notes)}` : null,
              n.instructions ? `Instructions: ${clean(n.instructions)}` : null,
            ].filter(Boolean);
            return `  Competitor ${n.domain.slice(0, STRATEGY_LIMITS.competitorDomainChars)}${label} — ${parts.join(" | ")}`;
          })
          .join("\n")}`
      : "";

  const currentYear = new Date().getFullYear();

  return `You are a senior SEO strategist for Tigon Golf Carts, working on the site "${domain}". Below is live Google SERP data (pulled from DataForSEO) for our priority keywords: our current organic position, each named competitor's position, the best-ranked competitor, and which SERP features (AI overview, featured snippet, etc.) are present and who owns them. A position of null means not ranking in the top 100.

CURRENT DATE RULE — TODAY'S YEAR IS ${currentYear}: Every recommendation must use ${currentYear} whenever it refers to the current year, including proposed page titles, headings, content outlines, and action steps. Never write 2025 (or any other past year) as if it were current. Only mention a past year when the supplied site/competitor data specifically requires a historical comparison; otherwise omit the year rather than guessing.

For each keyword, produce a concrete, keyword-specific recommendation for how to OUTRANK the competitors and move our SERP position up. Ground every recommendation in the actual positions and SERP features provided — reference where we stand versus the specific competitor ahead of us. Focus on the highest-leverage opportunities: keywords where we trail a competitor, are stuck just outside the top spots, or are missing from owned SERP features.

Tactics to consider (only when supported by the data): content depth/intent match to beat the page ranking above us, local pack / Google Business optimization when local_pack is present, internal linking and topical authority, title/meta CTR improvements for striking-distance positions, and schema/structured data for rich-result eligibility.${keywordIndexBlock}${pageInventoryBlock}

CONTENT HUBS & CLUSTERS — MANDATORY ANALYSIS: Group the keywords (using the FULL KEYWORD INDEX when provided) into topical clusters (e.g. by product line, service, location, or buyer question). Cross-reference each cluster against the PAGE INVENTORY: where a cluster has several keywords but no dedicated hub page (a pillar page that targets the cluster's head term and links to supporting pages), recommend CREATING that hub page, and where supporting cluster pages are missing (especially keywords where we rank null but a competitor ranks), recommend creating them and internally linking them to the hub. Express these as normal recommendations: pick the cluster's head keyword as "keyword", set "targetPageUrl" to null when the hub/supporting page doesn't exist yet, name the cluster in the "summary" (e.g. 'Hub play for the "lithium batteries" cluster: ...'), and use "create" action steps for the new pages plus "update" steps for internal links from existing pages.

For each keyword return: "keyword" (must exactly match one of the input keywords), "priority" ("high" | "medium" | "low" — higher when the gap is larger or the keyword is high-value and winnable), "summary" (1-2 sentences on the opportunity and the move, grounded in the numbers), "targetPageUrl" (the exact URL of the existing page to update, copied from the PAGE INVENTORY, or null when no existing page fits), "suggestedTitle" (the SEO-optimized page title to use — only set this when THIS keyword is the primary focus of that page; see ONE-URL-ONE-H1 RULE below), and "actionPlan": an ordered list of concrete steps. Each step has "actionType" (EXACTLY "create" if the step produces a brand-new page or asset that does not yet exist, or "update" if it modifies/improves an existing page or asset), "step" (a short imperative that MUST begin with the word "Create" or "Update" matching the actionType), "detail" (how to do it for this keyword), and "expectedImpact" (what rank/visibility change it should drive). Every single step must have an actionType of "create" or "update" and a "step" string starting with that exact word — never use any other leading verb.

ONE-URL-ONE-H1 RULE — THIS IS MANDATORY: Each existing page URL may only have its H1 heading and <title> tag changed for ONE keyword — the highest-priority keyword that is the best topical fit for that page. Assign URLs greedily by priority (high first). Once a URL is "claimed" by a keyword as its primary H1/title target, every other keyword that might seem to suit that same URL MUST follow one of these two paths instead:
  PATH A — ADD A SECTION (preferred when the page is topically adjacent): Keep the existing H1 and <title> unchanged. Recommend adding a new H2 or H3 subsection to the page that targets the secondary keyword. Action steps for this path must describe: writing a new H2/H3 heading that targets the keyword, adding 2–3 supporting paragraphs beneath it, and updating internal links to point to the new section with the keyword as anchor text. Do NOT include any step that rewrites the H1 or <title> of the claimed URL.
  PATH B — CREATE A NEW PAGE (required when the page intent does not fit the keyword): Set targetPageUrl to null. Recommend building a brand-new dedicated landing page or article for this keyword. The new page gets its own H1 and <title> optimized purely for this keyword. Action steps describe the full new-page creation.
The suggestedTitle field must be null (or omitted) for any recommendation that follows PATH A — a new title is only set when this recommendation IS the primary H1/title owner for that URL. Never include an action step that says "Update the H1" or "Rewrite the page title" for a URL that is already claimed by another keyword in this batch.

FEATURED SNIPPET OPPORTUNITIES: In addition to the main recommendations, examine the SERP data for keywords where "featured_snippet" appears in the serpFeatures list (owned by a competitor or unclaimed), AND for any keyword whose phrasing suggests snippet-worthiness ("how to", "what is", "best", "types of", comparison queries, list-style questions). For up to 5 of the highest-value such keywords, produce a dedicated featured snippet capture play and add it to the "featuredSnippetOpportunities" array. Each opportunity follows the exact same schema as a recommendation, but the summary must describe: (1) the snippet format to target — paragraph (direct answer ≤ 40 words), numbered list, bulleted list, or table, (2) who currently owns the snippet if anyone, and (3) why this keyword is a strong snippet candidate. Action steps must be snippet-specific: adding a direct-answer paragraph in the first 100 words of the page, restructuring content under question-phrasing H2/H3 headings, adding FAQ schema markup, creating a concise comparison table, or optimizing a numbered how-to list. If no keywords have clear snippet potential, return an empty "featuredSnippetOpportunities" array.

AI OVERVIEW OPPORTUNITIES: For every keyword in the input data, examine whether appearing in Google's AI Overview is achievable and high-value. Add entries to the "aiOverviewOpportunities" array for up to 5 of the best candidates. Prioritize keywords where "ai_overview" already appears in the serpFeatures list (owned by a competitor), keywords with informational intent (how-to, what-is, comparison, best-of, FAQ-style phrasing), and high-commercial-intent keywords where AI Overview placement would intercept buyers before organic results. Each entry follows the exact same schema as a recommendation. The summary must: (1) state whether an AI Overview is already present for this keyword and who is cited, (2) explain why this keyword has strong AI Overview potential, and (3) identify the content gap between our page and what the AI Overview currently surfaces. Action steps must be AI-Overview-specific — they should include: building E-E-A-T signals (expert authorship bylines, credentials, author schema), writing a concise authoritative answer paragraph in the first 200 words that directly answers the query, adding structured FAQ or HowTo schema markup so Google can extract the answer, earning citations from high-authority sources relevant to golf carts, optimizing page headings to mirror the natural-language phrasing Google's AI uses to summarize the topic, and implementing Speakable schema for voice/AI assistant eligibility. If no keywords have meaningful AI Overview potential, return an empty "aiOverviewOpportunities" array.

Respond with ONLY a JSON object, no markdown fences, of the exact shape:
{
  "recommendations": [
    {
      "keyword": "string",
      "priority": "high|medium|low",
      "summary": "string",
      "targetPageUrl": "string|null",
      "suggestedTitle": "string",
      "actionPlan": [ { "actionType": "create|update", "step": "string", "detail": "string", "expectedImpact": "string" } ]
    }
  ],
  "featuredSnippetOpportunities": [
    {
      "keyword": "string",
      "priority": "high|medium|low",
      "summary": "string",
      "targetPageUrl": "string|null",
      "suggestedTitle": "string",
      "actionPlan": [ { "actionType": "create|update", "step": "string", "detail": "string", "expectedImpact": "string" } ]
    }
  ],
  "aiOverviewOpportunities": [
    {
      "keyword": "string",
      "priority": "high|medium|low",
      "summary": "string",
      "targetPageUrl": "string|null",
      "suggestedTitle": "string",
      "actionPlan": [ { "actionType": "create|update", "step": "string", "detail": "string", "expectedImpact": "string" } ]
    }
  ]
}

BATCH SIZE — HARD LIMIT: Return AT MOST 15 entries in "recommendations" (plus up to 5 each in the two opportunity arrays). Do NOT try to cover every keyword — pick the 15 highest-impact plays for THIS run and finish the JSON completely. When a do-not-repeat list of prior plays appears below, strongly prefer keywords and plays NOT covered in it, so each batch rotates through fresh parts of the keyword landscape.

Cover the keywords where we have the most to gain (those where we trail or are unranked first). Do not invent positions, competitors, features, or page URLs beyond what is provided.${previousRecsBlock}${focusKeywordsBlock}${declinesBlock}${completionsBlock}${strategyNotesBlock}${competitorNotesBlock}

DATA:
${JSON.stringify({ domain, keywords })}`;
}

function parseAiResponse(text: string): ParsedAiResponse {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) {
    const salvaged = salvageRecommendations(cleaned);
    logger.warn({ salvaged: salvaged.length }, "SERP AI: no JSON object found — salvaged entries");
    return { rankings: salvaged, snippets: [], aiOverviews: [] };
  }

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
      recommendations?: RawRecommendation[];
      featuredSnippetOpportunities?: RawRecommendation[];
      aiOverviewOpportunities?: RawRecommendation[];
    };
    const rankings = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
    const snippets = Array.isArray(parsed.featuredSnippetOpportunities)
      ? parsed.featuredSnippetOpportunities
      : [];
    const aiOverviews = Array.isArray(parsed.aiOverviewOpportunities)
      ? parsed.aiOverviewOpportunities
      : [];
    if (rankings.length > 0 || snippets.length > 0 || aiOverviews.length > 0) {
      return { rankings, snippets, aiOverviews };
    }
  } catch {
    // The model likely hit the token limit and truncated the JSON mid-array.
    // Fall through to salvage whatever complete recommendations we can.
  }

  const salvaged = salvageRecommendations(cleaned);
  if (salvaged.length > 0) {
    logger.warn(
      { salvaged: salvaged.length },
      "SERP recommendations JSON was malformed/truncated — salvaged complete entries",
    );
    return { rankings: salvaged, snippets: [], aiOverviews: [] };
  }
  throw new Error("Model response missing recommendations array");
}

// Recover complete objects from a truncated/malformed `recommendations` array by
// walking the array and JSON-parsing each balanced top-level object. Anything
// cut off at the end is simply dropped rather than failing the whole batch.
function salvageRecommendations(text: string): RawRecommendation[] {
  const keyIdx = text.indexOf('"recommendations"');
  if (keyIdx === -1) return [];
  const arrStart = text.indexOf("[", keyIdx);
  if (arrStart === -1) return [];

  const out: RawRecommendation[] = [];
  let depth = 0;
  let objStart = -1;
  let inString = false;
  let escaped = false;

  for (let i = arrStart + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try {
          out.push(JSON.parse(text.slice(objStart, i + 1)) as RawRecommendation);
        } catch {
          // skip a malformed individual object
        }
        objStart = -1;
      }
    } else if (ch === "]" && depth === 0) {
      break;
    }
  }
  return out;
}

function normalizePriority(p: string | undefined): Priority {
  const v = (p ?? "").toLowerCase();
  return (PRIORITIES as readonly string[]).includes(v) ? (v as Priority) : "medium";
}

function normalizeActionPlan(plan: RawRecommendation["actionPlan"]): AiActionStep[] {
  if (!Array.isArray(plan)) return [];
  return plan
    .filter((s) => s && (s.step || s.detail))
    .map((s) => ({
      step: String(s.step ?? "").slice(0, 300),
      detail: String(s.detail ?? "").slice(0, 1000),
      expectedImpact: String(s.expectedImpact ?? "").slice(0, 500),
      actionType: resolveActionType({ step: s.step, actionType: s.actionType }),
    }));
}

// ── Public API ───────────────────────────────────────────────────────────────
export type SerpRecommendationsResult = {
  recommendations: SerpRecommendation[];
  run: typeof aiRunsTable.$inferSelect | null;
  cached: boolean;
};

export async function listSerpRecommendations(
  websiteId: number,
): Promise<SerpRecommendation[]> {
  const priorityRank = { high: 0, medium: 1, low: 2 } as const;
  const typeRank = (t: string) =>
    t === "featured_snippet" ? 1 : t === "ai_overview" ? 2 : 0;
  const rows = await db
    .select()
    .from(serpRecommendationsTable)
    .where(eq(serpRecommendationsTable.websiteId, websiteId));
  return rows.sort(
    (a, b) =>
      typeRank(a.recommendationType) - typeRank(b.recommendationType) ||
      priorityRank[a.priority] - priorityRank[b.priority] ||
      a.id - b.id,
  );
}

export async function latestSerpRun(
  websiteId: number,
): Promise<typeof aiRunsTable.$inferSelect | null> {
  const scope: SerpScope = "serp_site";
  const run = await db.query.aiRunsTable.findFirst({
    where: and(eq(aiRunsTable.scope, scope), eq(aiRunsTable.websiteId, websiteId)),
    orderBy: desc(aiRunsTable.createdAt),
  });
  return run ?? null;
}

// ── URL H1 lock enforcement ───────────────────────────────────────────────────
// Hard backstop for the ONE-URL-ONE-H1 RULE. Mutates the raw recommendation
// arrays in-place. Rankings are processed first (direct ranking impact is
// highest priority), then snippets, then AI overviews. Within each group,
// high-priority items claim URLs before medium and low.
const H1_STEP_RE =
  /\b(h1|title tag|page title|<title>|rewrite.{0,20}title|update.{0,20}title|change.{0,20}title|rewrite.{0,20}h1|update.{0,20}h1|change.{0,20}h1)\b/i;

function enforceUrlH1Lock(
  rankings: RawRecommendation[],
  snippets: RawRecommendation[],
  aiOverviews: RawRecommendation[],
): void {
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  const byPriority = (a: RawRecommendation, b: RawRecommendation) =>
    (priorityOrder[normalizePriority(a.priority)] ?? 1) -
    (priorityOrder[normalizePriority(b.priority)] ?? 1);

  // Process groups in importance order: rankings first, then snippets, then overviews.
  const groups = [rankings, snippets, aiOverviews];
  const claimedUrls = new Set<string>();

  for (const group of groups) {
    // Sort by priority within the group so high-value items claim their URLs first.
    const sorted = [...group].sort(byPriority);
    for (const rec of sorted) {
      const url = rec.targetPageUrl;
      if (typeof url !== "string" || !url) continue;

      if (!claimedUrls.has(url)) {
        // This rec is the primary H1/title owner for the URL.
        claimedUrls.add(url);
      } else {
        // URL already claimed — strip suggestedTitle and sanitize H1-related steps.
        rec.suggestedTitle = undefined;
        if (Array.isArray(rec.actionPlan)) {
          rec.actionPlan = rec.actionPlan.map((step) => {
            const stepText = step.step ?? "";
            const detailText = step.detail ?? "";
            if (H1_STEP_RE.test(stepText) || H1_STEP_RE.test(detailText)) {
              // Downgrade to an H2/H3 section addition on the existing page.
              return {
                ...step,
                actionType: "update",
                step: stepText
                  .replace(/\bH1\b/gi, "H2")
                  .replace(/\b(title tag|page title|<title>)\b/gi, "H2 heading")
                  .replace(/\b(rewrite|change)\b/gi, "Update"),
                detail:
                  `[URL already claimed by another keyword — targeting as H2/H3 section instead of H1/title] ${detailText}`.slice(
                    0,
                    1000,
                  ),
              };
            }
            return step;
          });
        }
      }
    }
  }
}

export async function generateSerpRecommendations(
  websiteId: number,
  triggeredBy: string,
  force: boolean,
): Promise<SerpRecommendationsResult> {
  const website = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, websiteId),
  });
  if (!website) throw new Error("Website not found");

  const scope: SerpScope = "serp_site";

  // Cost control: serialize live generations per website. Checked BEFORE the
  // cache read so concurrent callers get a clear 409 rather than a transient
  // empty/stale result while a generation is mid-write.
  if (inFlight.has(websiteId)) {
    throw new GenerationInProgressError(
      "A recommendation generation for this site is already in progress",
    );
  }

  // Cache check — reuse a recent generation unless an admin forces a refresh.
  const since = new Date(Date.now() - CACHE_HOURS * 60 * 60 * 1000);
  const recentRun = await db.query.aiRunsTable.findFirst({
    where: and(
      eq(aiRunsTable.scope, scope),
      eq(aiRunsTable.websiteId, websiteId),
      gte(aiRunsTable.createdAt, since),
    ),
    orderBy: desc(aiRunsTable.createdAt),
  });
  if (recentRun && !force) {
    const existing = await listSerpRecommendations(websiteId);
    return { recommendations: existing, run: recentRun, cached: true };
  }

  inFlight.add(websiteId);

  try {
    const context = await buildSerpContext(websiteId);
    if (!context) {
      throw new NoSerpDataError();
    }

    const prompt = buildPrompt(
      context.domain,
      context.keywords,
      context.keywordIndex,
      context.previousRecs,
      context.pages,
      context.focusKeywords,
      context.declines,
      context.completions,
      context.strategyNotes,
      context.competitorNotes,
    ) + "\nASSIGNED SKILLS (preserve required JSON output schema):\n" +
      (await assignedSkillInstructions("serp", "recommendations")).content;
    const knownPageUrls = new Set(context.pages.map((p) => p.url));
    const message = await anthropic.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      messages: [{ role: "user", content: prompt }],
    });

    const block = message.content[0];
    const text = block && block.type === "text" ? block.text : "";
    const { rankings: rawRankings, snippets: rawSnippets, aiOverviews: rawAiOverviews } = parseAiResponse(text);

    // Deterministic freshness backstop: even if the model ignores the
    // "do not repeat" instruction, drop any play that duplicates the previous
    // batch (same keyword + same rec type + same target page). Skipped when it
    // would empty the batch entirely (better a repeat than nothing). Runs
    // BEFORE the H1 lock so a dropped repeat can't claim a URL and strip the
    // title play from a surviving fresh recommendation.
    const dupeKey = (keyword: string, type: string, url: string | null | undefined) =>
      `${keyword.slice(0, 120).trim().toLowerCase()}|${type}|${(url ?? "").trim().toLowerCase()}`;
    const previousKeys = new Set(
      context.previousRecs.map((p) => dupeKey(p.keyword, p.recommendationType, p.targetPageUrl)),
    );
    // Compare on the URL that would actually be persisted: buildRow nulls out
    // any URL not present in the page inventory, so dedupe must do the same.
    const effectiveUrl = (u: unknown) =>
      typeof u === "string" && knownPageUrls.has(u) ? u : null;
    const dropRepeats = (rows: RawRecommendation[], type: string) =>
      rows.filter((r) => !previousKeys.has(dupeKey(r.keyword, type, effectiveUrl(r.targetPageUrl))));
    const freshRankings = dropRepeats(rawRankings, "ranking");
    const freshSnippets = dropRepeats(rawSnippets, "featured_snippet");
    const freshAiOverviews = dropRepeats(rawAiOverviews, "ai_overview");
    const totalFresh = freshRankings.length + freshSnippets.length + freshAiOverviews.length;
    if (totalFresh > 0) {
      const dropped =
        rawRankings.length + rawSnippets.length + rawAiOverviews.length - totalFresh;
      if (dropped > 0) {
        logger.info({ dropped }, "SERP AI: dropped repeat recommendations from previous batch");
      }
      rawRankings.length = 0;
      rawRankings.push(...freshRankings);
      rawSnippets.length = 0;
      rawSnippets.push(...freshSnippets);
      rawAiOverviews.length = 0;
      rawAiOverviews.push(...freshAiOverviews);
    }

    // Hard backstop: ensure each URL's H1/title is only changed by one keyword.
    // Runs AFTER dedupe so URL claims are only assigned among rows that will
    // actually be inserted.
    enforceUrlH1Lock(rawRankings, rawSnippets, rawAiOverviews);

    const inputTokens = message.usage?.input_tokens ?? 0;
    const outputTokens = message.usage?.output_tokens ?? 0;
    const costUsd = estimateCostUsd(inputTokens, outputTokens);

    // Resolve current positions per keyword so each row carries a SERP snapshot.
    // Covers EVERY tracked keyword (not just the detailed slice) so the model
    // can target any keyword from the full index.
    const ctxByKeyword = context.ctxByKeyword;

    const buildRow = (r: RawRecommendation, recType: string, runId: number) => {
      const ctx = ctxByKeyword.get(r.keyword);
      // For featured snippet opportunities the keyword may not match a tracked
      // keyword exactly — use position null in that case.
      const targetPageUrl =
        typeof r.targetPageUrl === "string" && knownPageUrls.has(r.targetPageUrl)
          ? r.targetPageUrl
          : null;
      const suggestedTitle =
        typeof r.suggestedTitle === "string" && r.suggestedTitle.trim().length > 0
          ? r.suggestedTitle.trim().slice(0, 500)
          : null;
      return {
        websiteId,
        keywordId: context.keywordIdByText.get(r.keyword) ?? null,
        keyword: r.keyword.slice(0, 300),
        ourPosition: ctx?.ourPosition ?? null,
        targetCompetitorDomain: ctx?.bestCompetitor?.domain ?? null,
        targetCompetitorPosition: ctx?.bestCompetitor?.position ?? null,
        targetPageUrl,
        suggestedTitle,
        priority: normalizePriority(r.priority),
        summary: String(r.summary ?? "").slice(0, 2000),
        actionPlan: normalizeActionPlan(r.actionPlan),
        recommendationType: recType,
        runId,
      };
    };

    // Atomic write: record the run, drop the prior batch, and insert the new
    // recommendations together so a mid-sequence failure can't leave a fresh
    // run row paired with empty/partial recommendations.
    const { run, inserted } = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(aiRunsTable)
        .values({
          scope,
          websiteId,
          model: MODEL,
          inputTokens,
          outputTokens,
          costUsd: costUsd.toFixed(6),
          insightCount: rawRankings.length + rawSnippets.length + rawAiOverviews.length,
          triggeredBy: `${triggeredBy}:serp`,
          // Transparency: record what strategy context the AI saw for this run.
          // Counts are capped at the STRATEGY_LIMITS the prompt builder applies,
          // so the line reflects what the model was actually shown.
          contextSummary: {
            focusKeywords: Math.min(
              context.focusKeywords.size,
              STRATEGY_LIMITS.maxFocusKeywords,
            ),
            declinedPlays: Math.min(context.declines.length, STRATEGY_LIMITS.maxDeclines),
            completedSteps: Math.min(
              context.completions.length,
              STRATEGY_LIMITS.maxCompletions,
            ),
            hasStrategyNotes: context.strategyNotes != null,
          },
        })
        .returning();

      await tx
        .delete(serpRecommendationsTable)
        .where(eq(serpRecommendationsTable.websiteId, websiteId));

      const toInsert = [
        ...rawRankings
          .filter((r) => r.keyword && ctxByKeyword.has(r.keyword))
          .map((r) => buildRow(r, "ranking", run.id)),
        ...rawSnippets
          .filter((r) => r.keyword)
          .map((r) => buildRow(r, "featured_snippet", run.id)),
        ...rawAiOverviews
          .filter((r) => r.keyword)
          .map((r) => buildRow(r, "ai_overview", run.id)),
      ];

      let inserted: SerpRecommendation[] = [];
      if (toInsert.length > 0) {
        inserted = await tx.insert(serpRecommendationsTable).values(toInsert).returning();
      }
      return { run, inserted };
    });

    logger.info(
      { websiteId, inputTokens, outputTokens, costUsd, count: inserted.length },
      "SERP AI recommendations generated",
    );

    return {
      recommendations: await listSerpRecommendations(websiteId),
      run,
      cached: false,
    };
  } finally {
    inFlight.delete(websiteId);
  }
}
