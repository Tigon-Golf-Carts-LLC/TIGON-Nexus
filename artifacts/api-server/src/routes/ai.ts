import { Router } from "express";
import {
  db,
  websitesTable,
  aiInsightsTable,
  aiRunsTable,
  aiDigestsTable,
  type AiInsight,
  type AiDigest,
} from "@workspace/db";
import { desc, eq, sql, and, isNull } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import {
  GenerateAiInsightsBody,
  UpdateAiInsightBody,
  AiAssistBody,
  MarkAllAiInsightsReviewedBody,
} from "@workspace/api-zod";
import {
  listInsights,
  generateInsights,
  generateDigest,
  generateCopyVariations,
  captureWebsiteSnapshot,
  capturePortfolioSnapshot,
  GenerationInProgressError,
} from "../lib/aiService";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

function formatInsight(i: AiInsight & { websiteDomain?: string | null }) {
  return {
    id: i.id,
    scope: i.scope,
    websiteId: i.websiteId,
    websiteDomain: i.websiteDomain ?? null,
    category: i.category,
    title: i.title,
    summary: i.summary,
    priority: i.priority,
    expectedImpact: i.expectedImpact ?? null,
    actionPlan: i.actionPlan ?? [],
    status: i.status,
    snoozedUntil: i.snoozedUntil ? i.snoozedUntil.toISOString() : null,
    doneAt: i.doneAt ? i.doneAt.toISOString() : null,
    reviewedBy: i.reviewedBy ?? null,
    createdAt: i.createdAt.toISOString(),
  };
}

function formatRun(r: typeof aiRunsTable.$inferSelect) {
  return {
    id: r.id,
    scope: r.scope,
    websiteId: r.websiteId,
    model: r.model,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costUsd: Number(r.costUsd),
    insightCount: r.insightCount,
    triggeredBy: r.triggeredBy,
    contextSummary: r.contextSummary ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

function formatDigest(d: AiDigest) {
  return {
    id: d.id,
    weekOf: d.weekOf.toISOString(),
    summary: d.summary,
    topActions: d.topActions ?? [],
    createdAt: d.createdAt.toISOString(),
  };
}

router.get("/ai/insights", requireAuth, async (req, res) => {
  try {
    const scope = String(req.query.scope ?? "");
    if (scope !== "portfolio" && scope !== "site") {
      res.status(400).json({ error: "scope must be 'portfolio' or 'site'" });
      return;
    }
    const websiteId =
      req.query.websiteId != null ? Number(req.query.websiteId) : null;
    if (scope === "site" && (websiteId == null || Number.isNaN(websiteId))) {
      res.status(400).json({ error: "websiteId is required for site scope" });
      return;
    }
    const statusFilter = String(req.query.status ?? "active");

    const insights = await listInsights(scope, scope === "site" ? websiteId : null, statusFilter);
    res.json(insights.map(formatInsight));
  } catch (err) {
    req.log.error({ err }, "Failed to list AI insights");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/ai/insights/last-run", requireAuth, async (req, res) => {
  try {
    const scope = String(req.query.scope ?? "");
    if (scope !== "portfolio" && scope !== "site") {
      res.status(400).json({ error: "scope must be 'portfolio' or 'site'" });
      return;
    }
    const websiteId =
      req.query.websiteId != null ? Number(req.query.websiteId) : null;
    if (scope === "site" && (websiteId == null || Number.isNaN(websiteId))) {
      res.status(400).json({ error: "websiteId is required for site scope" });
      return;
    }

    const conds =
      scope === "site"
        ? and(eq(aiRunsTable.scope, "site"), eq(aiRunsTable.websiteId, websiteId!))
        : and(eq(aiRunsTable.scope, "portfolio"), isNull(aiRunsTable.websiteId));

    const [latest] = await db
      .select()
      .from(aiRunsTable)
      .where(conds)
      .orderBy(desc(aiRunsTable.createdAt))
      .limit(1);

    res.json(latest ? formatRun(latest) : null);
  } catch (err) {
    req.log.error({ err }, "Failed to get last AI run");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/ai/insights/generate", requireAuth, async (req, res) => {
  try {
    const body = GenerateAiInsightsBody.parse(req.body);
    const websiteId = body.scope === "site" ? body.websiteId ?? null : null;
    if (body.scope === "site" && websiteId == null) {
      res.status(400).json({ error: "websiteId is required for site scope" });
      return;
    }

    // Cost control: forcing a fresh live generation (bypassing the cache) is an
    // admin-only action. Non-force requests are cache-respecting and open to all.
    if ((body.force ?? false) && req.userRole !== "admin") {
      res.status(403).json({ error: "Admin access required to force a fresh generation" });
      return;
    }

    const result = await generateInsights(
      body.scope,
      websiteId,
      "manual",
      body.force ?? false,
    );

    res.status(result.cached ? 200 : 200).json({
      insights: result.insights.map(formatInsight),
      run: result.run ? formatRun(result.run) : null,
      cached: result.cached,
    });
  } catch (err) {
    if (err instanceof GenerationInProgressError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof Error && err.message === "Website not found") {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    req.log.error({ err }, "Failed to generate AI insights");
    res.status(500).json({ error: "Failed to generate insights. Please try again." });
  }
});

router.patch("/ai/insights/:insightId", requireAuth, async (req, res) => {
  try {
    const insightId = Number(req.params.insightId);
    const body = UpdateAiInsightBody.parse(req.body);

    const existing = await db.query.aiInsightsTable.findFirst({
      where: eq(aiInsightsTable.id, insightId),
    });
    if (!existing) {
      res.status(404).json({ error: "Insight not found" });
      return;
    }

    const update: Partial<typeof aiInsightsTable.$inferInsert> = {
      status: body.status,
    };

    if (body.status === "done") {
      update.doneAt = new Date();
      update.reviewedBy = req.userEmail ?? null;
      // Capture a baseline metric snapshot for results tracking.
      if (existing.scope === "site" && existing.websiteId != null) {
        const site = await db.query.websitesTable.findFirst({
          where: eq(websitesTable.id, existing.websiteId),
        });
        if (site) update.metricSnapshot = captureWebsiteSnapshot(site);
      } else {
        const sites = await db.select().from(websitesTable);
        update.metricSnapshot = capturePortfolioSnapshot(sites);
      }
    } else if (body.status === "snoozed") {
      update.snoozedUntil = body.snoozedUntil
        ? new Date(body.snoozedUntil)
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }

    const [updated] = await db
      .update(aiInsightsTable)
      .set(update)
      .where(eq(aiInsightsTable.id, insightId))
      .returning();

    const domain =
      updated.websiteId != null
        ? (
            await db.query.websitesTable.findFirst({
              where: eq(websitesTable.id, updated.websiteId),
            })
          )?.domain ?? null
        : null;

    res.json(formatInsight({ ...updated, websiteDomain: domain }));
  } catch (err) {
    req.log.error({ err }, "Failed to update AI insight");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/ai/insights/mark-all-reviewed", requireAuth, async (req, res) => {
  try {
    const parsed = MarkAllAiInsightsReviewedBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }
    const body = parsed.data;
    const websiteId =
      body.scope === "site" ? body.websiteId ?? null : null;
    if (body.scope === "site" && websiteId == null) {
      res.status(400).json({ error: "websiteId is required for site scope" });
      return;
    }

    // Capture a single baseline snapshot reused for every insight in scope.
    let snapshot: ReturnType<typeof captureWebsiteSnapshot> | null = null;
    if (body.scope === "site" && websiteId != null) {
      const site = await db.query.websitesTable.findFirst({
        where: eq(websitesTable.id, websiteId),
      });
      if (!site) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      snapshot = captureWebsiteSnapshot(site);
    } else {
      const sites = await db.select().from(websitesTable);
      snapshot = capturePortfolioSnapshot(sites);
    }

    const scopeCondition =
      body.scope === "site" && websiteId != null
        ? and(
            eq(aiInsightsTable.scope, "site"),
            eq(aiInsightsTable.websiteId, websiteId),
          )
        : and(
            eq(aiInsightsTable.scope, "portfolio"),
            isNull(aiInsightsTable.websiteId),
          );

    const updated = await db
      .update(aiInsightsTable)
      .set({
        status: "done",
        doneAt: new Date(),
        reviewedBy: req.userEmail ?? null,
        metricSnapshot: snapshot,
      })
      .where(and(eq(aiInsightsTable.status, "new"), scopeCondition))
      .returning({ id: aiInsightsTable.id });

    await writeAuditLog({
      entityType: "ai_insight",
      entityId: updated.map((u) => u.id).join(","),
      action: "ai_insights_mark_all_reviewed",
      actorEmail: req.userEmail,
      summary: `Marked ${updated.length} ${body.scope} AI insight(s) reviewed & fixed`,
      metadata: { scope: body.scope, websiteId, count: updated.length },
    }).catch(() => {});

    res.json({ count: updated.length });
  } catch (err) {
    req.log.error({ err }, "Failed to mark all AI insights reviewed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/ai/results", requireAuth, async (req, res) => {
  try {
    const done = await db
      .select()
      .from(aiInsightsTable)
      .where(eq(aiInsightsTable.status, "done"))
      .orderBy(desc(aiInsightsTable.doneAt));

    const allSites = await db.select().from(websitesTable);
    const siteMap = new Map(allSites.map((s) => [s.id, s]));
    const portfolioNow = capturePortfolioSnapshot(allSites);

    const results = done.map((i) => {
      const baseline = i.metricSnapshot ?? null;
      let current = null;
      if (i.scope === "site" && i.websiteId != null) {
        const site = siteMap.get(i.websiteId);
        current = site ? captureWebsiteSnapshot(site) : null;
      } else {
        current = portfolioNow;
      }

      // All deltas are improvement-oriented: positive = better.
      const delta = (a: number | undefined, b: number | undefined) =>
        baseline && current && a != null && b != null ? +(a - b).toFixed(2) : null;

      // Average position is inverted: a lower rank number is an improvement, so
      // report (baseline - current) to keep "positive = better" consistent.
      const positionDelta =
        baseline && current && current.avgPosition7d != null && baseline.avgPosition7d != null
          ? +(baseline.avgPosition7d - current.avgPosition7d).toFixed(2)
          : null;

      const domain = i.websiteId != null ? (siteMap.get(i.websiteId)?.domain ?? null) : null;

      return {
        insight: formatInsight({ ...i, websiteDomain: domain }),
        baseline,
        current,
        clicksDelta: delta(current?.clicks7d, baseline?.clicks7d),
        impressionsDelta: delta(current?.impressions7d, baseline?.impressions7d),
        ctrDelta: delta(current?.ctr7d, baseline?.ctr7d),
        positionDelta,
      };
    });

    res.json(results);
  } catch (err) {
    req.log.error({ err }, "Failed to get AI results");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/ai/digest", requireAuth, async (req, res) => {
  try {
    const latest = await db
      .select()
      .from(aiDigestsTable)
      .orderBy(desc(aiDigestsTable.createdAt))
      .limit(1);
    res.json(latest.length > 0 ? formatDigest(latest[0]) : null);
  } catch (err) {
    req.log.error({ err }, "Failed to get AI digest");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/ai/digest/generate", requireAuth, requireAdmin, async (req, res) => {
  try {
    const digest = await generateDigest("manual");
    res.json(formatDigest(digest));
  } catch (err) {
    if (err instanceof GenerationInProgressError) {
      res.status(409).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to generate AI digest");
    res.status(500).json({ error: "Failed to generate digest. Please try again." });
  }
});

router.get("/ai/usage", requireAuth, requireAdmin, async (req, res) => {
  try {
    const [totals] = await db
      .select({
        totalRuns: sql<number>`count(*)::int`,
        totalInputTokens: sql<number>`coalesce(sum(${aiRunsTable.inputTokens}), 0)::int`,
        totalOutputTokens: sql<number>`coalesce(sum(${aiRunsTable.outputTokens}), 0)::int`,
        totalCostUsd: sql<number>`coalesce(sum(${aiRunsTable.costUsd}), 0)::float`,
      })
      .from(aiRunsTable);

    const recentRuns = await db
      .select()
      .from(aiRunsTable)
      .orderBy(desc(aiRunsTable.createdAt))
      .limit(25);

    res.json({
      totalRuns: totals?.totalRuns ?? 0,
      totalInputTokens: totals?.totalInputTokens ?? 0,
      totalOutputTokens: totals?.totalOutputTokens ?? 0,
      totalCostUsd: totals?.totalCostUsd ?? 0,
      recentRuns: recentRuns.map(formatRun),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get AI usage");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/ai/assist", requireAuth, async (req, res) => {
  try {
    if (req.userRole !== "admin" && req.userRole !== "publisher") {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const body = AiAssistBody.parse(req.body);
    const variations = await generateCopyVariations(
      body.topic,
      body.platforms,
      body.tone ?? null,
      String(req.userId ?? "unknown"),
    );
    res.json({ variations });
  } catch (err) {
    req.log.error({ err }, "Failed to generate AI copy assist");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
