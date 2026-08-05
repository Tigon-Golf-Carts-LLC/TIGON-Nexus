import {
  db,
  websitePageFocusKeywordsTable,
  serpRecommendationDeclinesTable,
  serpRecommendationsTable,
  serpRecommendationStepCompletionsTable,
  websitesTable,
  websiteCompetitorsTable,
  competitorStrategyNotesTable,
  type PageFocusKeyword,
  type SerpRecommendationDecline,
  type SerpRecommendationStepCompletion,
} from "@workspace/db";
import { and, asc, desc, eq } from "drizzle-orm";
import { logger } from "./logger";

// ── Focus Keywords ────────────────────────────────────────────────────────────

/**
 * List all focus keyword assignments for a website.
 */
export async function listPageFocusKeywords(
  websiteId: number,
): Promise<PageFocusKeyword[]> {
  return db
    .select()
    .from(websitePageFocusKeywordsTable)
    .where(eq(websitePageFocusKeywordsTable.websiteId, websiteId))
    .orderBy(asc(websitePageFocusKeywordsTable.url));
}

/**
 * Returns a Map<url, focusKeyword> for use in AI prompt building.
 */
export async function getFocusKeywordsMap(
  websiteId: number,
): Promise<Map<string, string>> {
  const rows = await listPageFocusKeywords(websiteId);
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.url, r.focusKeyword);
  return map;
}

/**
 * Upsert a focus keyword assignment for a URL.
 * Passing an empty focusKeyword deletes the assignment.
 */
export async function setPageFocusKeyword(
  websiteId: number,
  url: string,
  focusKeyword: string,
  source: "manual" | "promoted",
  userId: number | null,
): Promise<PageFocusKeyword | null> {
  if (!focusKeyword.trim()) {
    await db
      .delete(websitePageFocusKeywordsTable)
      .where(
        and(
          eq(websitePageFocusKeywordsTable.websiteId, websiteId),
          eq(websitePageFocusKeywordsTable.url, url),
        ),
      );
    return null;
  }

  const now = new Date();
  const [row] = await db
    .insert(websitePageFocusKeywordsTable)
    .values({ websiteId, url, focusKeyword: focusKeyword.trim(), source, setByUserId: userId, updatedAt: now })
    .onConflictDoUpdate({
      target: [websitePageFocusKeywordsTable.websiteId, websitePageFocusKeywordsTable.url],
      set: { focusKeyword: focusKeyword.trim(), source, setByUserId: userId, updatedAt: now },
    })
    .returning();
  return row ?? null;
}

// ── Completed steps ───────────────────────────────────────────────────────────

/**
 * List all checked-off action steps for a website, newest first. Fed into AI
 * generation so completed work is never re-recommended.
 */
export async function listStepCompletions(
  websiteId: number,
): Promise<SerpRecommendationStepCompletion[]> {
  return db
    .select()
    .from(serpRecommendationStepCompletionsTable)
    .where(eq(serpRecommendationStepCompletionsTable.websiteId, websiteId))
    .orderBy(desc(serpRecommendationStepCompletionsTable.completedAt));
}

// ── Competitor strategy notes ─────────────────────────────────────────────────

export type CompetitorNoteContext = {
  domain: string;
  label: string | null;
  notes: string | null;
  instructions: string | null;
};

/**
 * List per-competitor strategy notes for a website (joined to the competitor's
 * domain/label), for AI prompt building. Rows where both notes and
 * instructions are blank are dropped.
 */
export async function listCompetitorNotes(
  websiteId: number,
): Promise<CompetitorNoteContext[]> {
  const rows = await db
    .select({
      domain: websiteCompetitorsTable.domain,
      label: websiteCompetitorsTable.label,
      notes: competitorStrategyNotesTable.notes,
      instructions: competitorStrategyNotesTable.instructions,
    })
    .from(competitorStrategyNotesTable)
    .innerJoin(
      websiteCompetitorsTable,
      eq(competitorStrategyNotesTable.competitorId, websiteCompetitorsTable.id),
    )
    .where(eq(competitorStrategyNotesTable.websiteId, websiteId))
    .orderBy(asc(websiteCompetitorsTable.domain));

  return rows
    .map((r) => ({
      domain: r.domain,
      label: r.label,
      notes: r.notes?.trim() || null,
      instructions: r.instructions?.trim() || null,
    }))
    .filter((r) => r.notes !== null || r.instructions !== null);
}

// ── Declines ──────────────────────────────────────────────────────────────────

/**
 * List all previously declined recommendations for a website, newest first.
 */
export async function listDeclines(
  websiteId: number,
): Promise<SerpRecommendationDecline[]> {
  return db
    .select()
    .from(serpRecommendationDeclinesTable)
    .where(eq(serpRecommendationDeclinesTable.websiteId, websiteId))
    .orderBy(desc(serpRecommendationDeclinesTable.declinedAt));
}

/**
 * Record a declined recommendation (snapshots the recommendation) and removes
 * the recommendation row so it no longer shows in the active list.
 */
export async function createDecline(
  websiteId: number,
  snapshot: {
    keyword: string;
    targetPageUrl: string | null;
    suggestedTitle: string | null;
    summary: string | null;
  },
  reason: string,
  declinedBy: string | null,
  recommendationId?: number,
): Promise<SerpRecommendationDecline> {
  const [decline] = await db
    .insert(serpRecommendationDeclinesTable)
    .values({
      websiteId,
      keyword: snapshot.keyword,
      targetPageUrl: snapshot.targetPageUrl ?? null,
      suggestedTitle: snapshot.suggestedTitle ?? null,
      summary: snapshot.summary ?? null,
      reason,
      declinedBy,
    })
    .returning();

  if (recommendationId != null) {
    await db
      .delete(serpRecommendationsTable)
      .where(
        and(
          eq(serpRecommendationsTable.id, recommendationId),
          eq(serpRecommendationsTable.websiteId, websiteId),
        ),
      );
  }

  logger.info(
    { websiteId, keyword: snapshot.keyword, recommendationId },
    "SERP recommendation declined",
  );

  return decline!;
}

// ── Update recommendation target URL ──────────────────────────────────────────

/**
 * Update the target page URL (and optionally suggested title) on a recommendation.
 */
export async function updateRecommendationUrl(
  websiteId: number,
  recommendationId: number,
  targetPageUrl: string | null,
  suggestedTitle?: string | null,
): Promise<boolean> {
  const values: Record<string, unknown> = { targetPageUrl };
  if (suggestedTitle !== undefined) values.suggestedTitle = suggestedTitle;
  const [updated] = await db
    .update(serpRecommendationsTable)
    .set(values)
    .where(
      and(
        eq(serpRecommendationsTable.id, recommendationId),
        eq(serpRecommendationsTable.websiteId, websiteId),
      ),
    )
    .returning({ id: serpRecommendationsTable.id });
  return !!updated;
}

// ── Strategy Notes Markdown ───────────────────────────────────────────────────

const MD_SEO_ANALYSIS_PLAN = `## SEO Strategy Analysis Plan

### How These Notes Are Used
Every time AI recommendations are generated, this file is read as a constraint layer:
- Pages in the **Focus Keywords** table have locked focus keywords — the AI must never change their primary topic or rewrite their title intent away from the locked keyword. Instead it recommends *adding* depth, structured data, or supporting content.
- Keywords in the **Declined Recommendations Log** are still pursued — but the AI produces a *different* strategy respecting the stated reason, so the same mistake is never repeated.

---

### Monthly Review Checklist

- [ ] Run a fresh SERP scan to capture current positions
- [ ] Regenerate AI recommendations (they will respect these notes automatically)
- [ ] Review each new recommendation against the Declined Log below — add a new entry if the AI repeated an approach that should be blocked
- [ ] Update Focus Keywords for any pages with new content focus or ownership changes
- [ ] Export and share this file with the content/SEO team as the strategy brief
- [ ] Compare position changes month-over-month and note wins/losses in a team doc

---

### Keyword-Page Mapping Audit (Monthly)

1. Review all Focus Keyword assignments against current SERP positions
2. For any page still far from position #1 for its locked keyword: recommend adding content depth, FAQ sections, internal links, and structured data — never changing the primary keyword
3. Identify any keyword without a Focus Keyword assignment and evaluate whether a page should own it

---

### Content Gap Decision Framework

| Situation | Recommended Action |
|-----------|-------------------|
| Existing page has relevance > 60% for the keyword | **UPDATE** — add depth, schema, internal links |
| No page is a reasonable match | **CREATE** — new standalone page for the keyword |
| Competitor owns a Featured Snippet / AI Overview | **UPDATE** — add direct-answer content at the top of the target page |
| Local Pack present, we're missing | **UPDATE** — Google Business + local landing page optimization |
| We rank #2–#5 (striking distance) | **UPDATE** — title/meta CTR improvements + content relevance signals |

---

### Priority Tiers for Recommendations

1. **Tier 1 — High priority:** Keywords where we are unranked or trail a competitor by 10+ positions and the keyword is high commercial value
2. **Tier 2 — Medium priority:** Keywords in positions #5–#20 with a clear path to #1–#3
3. **Tier 3 — Low priority:** Keywords where we already rank well or the opportunity is small

---

### Decline vs. Redirect Pattern
When a declined reason suggests the approach is fundamentally wrong for the brand/site:
- Decline it with a specific reason explaining the brand constraint
- Set a Focus Keyword on the affected URL locking in the correct angle
- The AI will not repeat the conflicting play on next generation`;

/**
 * Build the Strategy Notes Markdown document for a website.
 * This is fed to the AI on next generation and shared with the SEO team.
 */
export async function buildStrategyNotesMarkdown(websiteId: number): Promise<string> {
  const [website, focusKeywords, declines, completions] = await Promise.all([
    db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) }),
    listPageFocusKeywords(websiteId),
    listDeclines(websiteId),
    listStepCompletions(websiteId),
  ]);

  const domain = website?.domain ?? `website #${websiteId}`;
  const generatedAt = new Date().toISOString().slice(0, 10);

  const lines: string[] = [];
  lines.push(`# SEO Strategy Notes — ${domain}`);
  lines.push(`_Generated ${generatedAt} by TIGON Nexus. Feed this file into your AI content brief or share with your SEO team._`);
  lines.push("");
  lines.push("---");
  lines.push("");

  // ── Focus Keywords ──────────────────────────────────────────────────────────
  lines.push("## Focus Keywords (Locked Per Page)");
  lines.push("");
  lines.push("These pages have an established focus keyword. The AI will NOT change the primary topic of these pages — it will only recommend adding content to reinforce the focus keyword.");
  lines.push("");

  if (focusKeywords.length === 0) {
    lines.push("_No focus keywords assigned yet. Use the \"Change URL\" button on any recommendation card to lock a focus keyword to a page._");
  } else {
    lines.push("| URL | Focus Keyword | Source | Last Updated |");
    lines.push("|-----|---------------|--------|--------------|");
    for (const fk of focusKeywords) {
      const date = fk.updatedAt.toISOString().slice(0, 10);
      lines.push(`| ${fk.url} | **${fk.focusKeyword}** | ${fk.source} | ${date} |`);
    }
  }
  lines.push("");
  lines.push("---");
  lines.push("");

  // ── Declined Recommendations ────────────────────────────────────────────────
  lines.push("## Declined Recommendations Log");
  lines.push("");
  lines.push("These approaches were reviewed and **declined** by the team. The AI has been instructed to avoid repeating these exact plays — it will produce a different strategy for the same keyword that respects the stated reason.");
  lines.push("");

  if (declines.length === 0) {
    lines.push("_No recommendations declined yet. Use the \"Dismiss\" button on any recommendation card to log a decline with a reason._");
  } else {
    lines.push("| Date | Keyword | Declined Play | Reason |");
    lines.push("|------|---------|---------------|--------|");
    for (const d of declines) {
      const date = d.declinedAt.toISOString().slice(0, 10);
      const play = d.suggestedTitle
        ? `${d.suggestedTitle}${d.targetPageUrl ? ` → ${d.targetPageUrl}` : ""}`
        : d.targetPageUrl ?? "General recommendation";
      const reason = d.reason.replace(/\|/g, "\\|").replace(/\n/g, " ");
      const keyword = d.keyword.replace(/\|/g, "\\|");
      lines.push(`| ${date} | ${keyword} | ${play} | ${reason} |`);
    }
  }
  lines.push("");
  lines.push("---");
  lines.push("");

  // ── Completed Work Log ──────────────────────────────────────────────────────
  lines.push("## Completed Work Log");
  lines.push("");
  lines.push("These action steps were checked off by your team. The AI will **not re-recommend** the same tactical execution on these items — it will build on top of work that has already been done rather than repeating it.");
  lines.push("");

  if (completions.length === 0) {
    lines.push("_No action steps completed yet. Check off steps on any recommendation card to log completed work here._");
  } else {
    lines.push("| Date | Keyword | Completed Step | Type | Completed By |");
    lines.push("|------|---------|----------------|------|--------------|");
    for (const c of completions) {
      const date = c.completedAt.toISOString().slice(0, 10);
      const keyword = c.keyword.replace(/\|/g, "\\|");
      const step = c.stepText.replace(/\|/g, "\\|").replace(/\n/g, " ");
      const actionType = c.actionType ? c.actionType.toUpperCase() : "—";
      const by = c.completedBy ? c.completedBy.replace(/\|/g, "\\|") : "—";
      lines.push(`| ${date} | ${keyword} | ${step} | ${actionType} | ${by} |`);
    }
  }
  lines.push("");
  lines.push("---");
  lines.push("");

  // ── SEO Analysis Plan ───────────────────────────────────────────────────────
  lines.push(MD_SEO_ANALYSIS_PLAN);

  return lines.join("\n");
}
