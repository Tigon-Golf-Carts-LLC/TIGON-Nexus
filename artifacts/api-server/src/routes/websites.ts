import { Router } from "express";
import { z } from "zod/v4";
import {
  db,
  websitesTable,
  websiteDailyMetricsTable,
  websiteTopQueriesTable,
  websiteBreakdownsTable,
  websiteSearchSurfacesTable,
  youtubeVideosTable,
  merchantProductsTable,
  discoveriesTable,
} from "@workspace/db";
import { eq, desc, asc, ilike, and } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";
import {
  yoyAvailabilityForWebsite,
  yoySeriesForWebsite,
} from "../lib/archiveService";

const router = Router();

const SURFACE_ORDER = ["web", "image", "ai_overview", "shopping", "video"] as const;

function formatWebsite(w: typeof websitesTable.$inferSelect) {
  return {
    id: w.id,
    domain: w.domain,
    displayName: w.displayName ?? null,
    starred: w.starred,
    healthScore: w.healthScore,
    dataStatus: w.dataStatus,
    clicks7d: w.clicks7d,
    impressions7d: w.impressions7d,
    ctr7d: Number(w.ctr7d),
    avgPosition7d: Number(w.avgPosition7d),
    sessions7d: w.sessions7d ?? null,
    clicksChange: Number(w.clicksChange),
    impressionsChange: Number(w.impressionsChange),
    sessionsChange: w.sessionsChange != null ? Number(w.sessionsChange) : null,
    lastSynced: w.lastSynced?.toISOString() ?? null,
    tags: w.tags ?? [],
    gscPropertyUrl: w.gscPropertyUrl ?? null,
    ga4PropertyId: w.ga4PropertyId ?? null,
    bingSiteUrl: w.bingSiteUrl ?? null,
    yandexHostId: w.yandexHostId ?? null,
    bingClicks7d: w.bingClicks7d ?? null,
    bingImpressions7d: w.bingImpressions7d ?? null,
    yandexClicks7d: w.yandexClicks7d ?? null,
    yandexImpressions7d: w.yandexImpressions7d ?? null,
    cfRequests7d: w.cfRequests7d ?? null,
    cfThreatsBlocked7d: w.cfThreatsBlocked7d ?? null,
    cfCachePercent: w.cfCachePercent != null ? Number(w.cfCachePercent) : null,
    cfBotPercent: w.cfBotPercent != null ? Number(w.cfBotPercent) : null,
    youtubeChannelId: w.youtubeChannelId ?? null,
    ytSubscribers: w.ytSubscribers ?? null,
    ytViews28d: w.ytViews28d ?? null,
    ytWatchHours28d: w.ytWatchHours28d != null ? Number(w.ytWatchHours28d) : null,
    ytVideos: w.ytVideos ?? null,
    merchantCenterId: w.merchantCenterId ?? null,
    mcProductsActive: w.mcProductsActive ?? null,
    mcProductsDisapproved: w.mcProductsDisapproved ?? null,
    mcProductsPending: w.mcProductsPending ?? null,
    mcShoppingClicks7d: w.mcShoppingClicks7d ?? null,
    mcShoppingImpressions7d: w.mcShoppingImpressions7d ?? null,
    twilioPhoneNumber: w.twilioPhoneNumber ?? null,
    createdAt: w.createdAt.toISOString(),
  };
}

router.get("/websites", requireAuth, async (req, res) => {
  try {
    const { starred, search, sortBy, sortDir } = req.query as {
      starred?: string;
      search?: string;
      sortBy?: string;
      sortDir?: string;
    };

    let query = db.select().from(websitesTable);
    const conditions = [];

    if (starred === "true") {
      conditions.push(eq(websitesTable.starred, true));
    }
    if (search) {
      conditions.push(ilike(websitesTable.domain, `%${search}%`));
    }

    const filteredQuery = conditions.length > 0 ? query.where(and(...conditions)) : query;

    const validSortFields: Record<string, any> = {
      domain: websitesTable.domain,
      clicks: websitesTable.clicks7d,
      impressions: websitesTable.impressions7d,
      sessions: websitesTable.sessions7d,
      healthScore: websitesTable.healthScore,
      lastSynced: websitesTable.lastSynced,
    };

    const sortField = validSortFields[sortBy ?? ""] ?? websitesTable.clicks7d;
    const ordered =
      sortDir === "asc"
        ? filteredQuery.orderBy(asc(sortField))
        : filteredQuery.orderBy(desc(sortField));

    const websites = await ordered;
    res.json(websites.map(formatWebsite));
  } catch (err) {
    req.log.error({ err }, "Failed to list websites");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const topQueries = await db
      .select()
      .from(websiteTopQueriesTable)
      .where(eq(websiteTopQueriesTable.websiteId, websiteId))
      .orderBy(desc(websiteTopQueriesTable.clicks))
      .limit(20);

    const recentMetrics = await db
      .select()
      .from(websiteDailyMetricsTable)
      .where(eq(websiteDailyMetricsTable.websiteId, websiteId))
      .orderBy(asc(websiteDailyMetricsTable.date))
      .limit(28);

    const opportunityFlags = [];

    if (website.avgPosition7d && Number(website.avgPosition7d) >= 5 && Number(website.avgPosition7d) <= 15) {
      opportunityFlags.push({
        type: "striking_distance",
        label: "Striking Distance",
        description: `Average position ${Number(website.avgPosition7d).toFixed(1)} — just outside top 5. Small content improvements could move it up.`,
        priority: "high",
        affectedQuery: null,
      });
    }

    if (website.ctr7d && Number(website.ctr7d) < 0.02 && website.impressions7d > 100) {
      opportunityFlags.push({
        type: "low_ctr",
        label: "Low CTR",
        description: `CTR is ${(Number(website.ctr7d) * 100).toFixed(2)}% with ${website.impressions7d.toLocaleString()} impressions. Improving title/meta could significantly boost clicks.`,
        priority: "high",
        affectedQuery: null,
      });
    }

    if (Number(website.clicksChange) < -20) {
      opportunityFlags.push({
        type: "traffic_drop",
        label: "Traffic Drop",
        description: `Clicks dropped ${Math.abs(Number(website.clicksChange)).toFixed(0)}% vs previous period.`,
        priority: "high",
        affectedQuery: null,
      });
    }

    const risingQueries = topQueries.filter((q) => q.trend === "rising");
    if (risingQueries.length > 0) {
      opportunityFlags.push({
        type: "rising_query",
        label: "Rising Queries",
        description: `${risingQueries.length} ${
          risingQueries.length === 1 ? "query is" : "queries are"
        } trending up, including "${risingQueries[0].query}". Publish or refresh content to capture the momentum.`,
        priority: "medium",
        affectedQuery: risingQueries[0].query,
      });
    }

    res.json({
      website: formatWebsite(website),
      topQueries: topQueries.map((q) => ({
        query: q.query,
        page: q.page ?? null,
        clicks: q.clicks,
        impressions: q.impressions,
        ctr: Number(q.ctr),
        position: Number(q.position),
        trend: q.trend,
      })),
      topPages: [],
      recentMetrics: recentMetrics.map((m) => ({
        date: m.date,
        clicks: m.clicks,
        impressions: m.impressions,
        ctr: Number(m.ctr),
        avgPosition: Number(m.avgPosition),
        sessions: m.sessions ?? null,
      })),
      opportunityFlags,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get website");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/websites/:websiteId", requireAuth, async (req, res) => {
  try {
    if (req.userRole !== "admin") {
      res.status(403).json({ error: "Only admins can delete assets" });
      return;
    }

    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    // Remove any discovery rows for this asset so it isn't re-surfaced as "new".
    await db.delete(discoveriesTable).where(eq(discoveriesTable.websiteId, websiteId));
    // FK cascade / set-null cleans up all per-site series tables.
    await db.delete(websitesTable).where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.deleted",
      entityType: "website",
      entityId: websiteId,
      summary: `Deleted asset "${website.domain}"`,
      metadata: { domain: website.domain },
    });

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete website");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/websites/:websiteId/star", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const [updated] = await db
      .update(websitesTable)
      .set({ starred: !website.starred, updatedAt: new Date() })
      .where(eq(websitesTable.id, websiteId))
      .returning();

    res.json(formatWebsite(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to toggle website star");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Opening an asset's detail page marks it as seen: the discovery engine tags
// new domains "New — Unreviewed"; the first visit swaps that for "Seen".
// Idempotent — sites without the tag are returned unchanged.
router.patch("/websites/:websiteId/mark-seen", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const tags = website.tags ?? [];
    if (!tags.includes("New — Unreviewed")) {
      res.json(formatWebsite(website));
      return;
    }

    const nextTags = tags.filter((t) => t !== "New — Unreviewed");
    if (!nextTags.includes("Seen")) nextTags.push("Seen");

    const [updated] = await db
      .update(websitesTable)
      .set({ tags: nextTags, updatedAt: new Date() })
      .where(eq(websitesTable.id, websiteId))
      .returning();

    res.json(formatWebsite(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to mark website seen");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/metrics", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    // Take the MOST RECENT 28 days (desc + limit), then restore ascending order
    // for the chart. Anchoring to the latest window keeps YoY lookups aligned
    // once enough history exists.
    const recent = await db
      .select()
      .from(websiteDailyMetricsTable)
      .where(eq(websiteDailyMetricsTable.websiteId, websiteId))
      .orderBy(desc(websiteDailyMetricsTable.date))
      .limit(28);
    const daily = recent.reverse();

    const totals = daily.reduce(
      (acc, m) => ({
        clicks: acc.clicks + m.clicks,
        impressions: acc.impressions + m.impressions,
        sessions: acc.sessions + (m.sessions ?? 0),
        ctrSum: acc.ctrSum + Number(m.ctr),
        positionSum: acc.positionSum + Number(m.avgPosition),
        count: acc.count + 1,
      }),
      { clicks: 0, impressions: 0, sessions: 0, ctrSum: 0, positionSum: 0, count: 0 },
    );

    const { available: yoyAvailable } =
      await yoyAvailabilityForWebsite(websiteId);

    // Include the prior-year series whenever enough history exists. The window
    // is aligned to the returned daily points (~28), so this stays small. When
    // history is insufficient, yoy is null (honest absence — no backfill).
    const yoy = yoyAvailable
      ? await yoySeriesForWebsite(
          websiteId,
          daily.map((m) => new Date(m.date)),
        )
      : null;

    res.json({
      websiteId,
      period: 28,
      yoyAvailable,
      yoy,
      daily: daily.map((m) => ({
        date: m.date,
        clicks: m.clicks,
        impressions: m.impressions,
        ctr: Number(m.ctr),
        avgPosition: Number(m.avgPosition),
        sessions: m.sessions ?? null,
      })),
      totals: {
        clicks: totals.clicks,
        impressions: totals.impressions,
        avgCtr: totals.count > 0 ? totals.ctrSum / totals.count : 0,
        avgPosition: totals.count > 0 ? totals.positionSum / totals.count : 0,
        sessions: totals.sessions > 0 ? totals.sessions : null,
      },
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get website metrics");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/breakdowns", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const rows = await db
      .select()
      .from(websiteBreakdownsTable)
      .where(eq(websiteBreakdownsTable.websiteId, websiteId));

    const toItem = (r: typeof websiteBreakdownsTable.$inferSelect) => ({
      label: r.label,
      clicks: r.clicks ?? null,
      impressions: r.impressions ?? null,
      ctr: r.ctr != null ? Number(r.ctr) : null,
      position: r.position != null ? Number(r.position) : null,
      sessions: r.sessions ?? null,
      percentage: r.percentage != null ? Number(r.percentage) : null,
    });

    const byDimension = (dim: string) =>
      rows
        .filter((r) => r.dimension === dim)
        .sort((a, b) => (b.sessions ?? b.clicks ?? 0) - (a.sessions ?? a.clicks ?? 0))
        .map(toItem);

    res.json({
      websiteId,
      trafficSources: byDimension("traffic_source"),
      topPages: byDimension("top_page"),
      countries: byDimension("country"),
      devices: byDimension("device"),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get website breakdowns");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/queries", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const queries = await db
      .select()
      .from(websiteTopQueriesTable)
      .where(eq(websiteTopQueriesTable.websiteId, websiteId))
      .orderBy(desc(websiteTopQueriesTable.clicks))
      .limit(20);

    res.json(
      queries.map((q) => ({
        query: q.query,
        clicks: q.clicks,
        impressions: q.impressions,
        ctr: Number(q.ctr),
        position: Number(q.position),
        trend: q.trend,
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to get top queries");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/search-surfaces", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const rows = await db
      .select()
      .from(websiteSearchSurfacesTable)
      .where(eq(websiteSearchSurfacesTable.websiteId, websiteId));

    const surfaces = rows
      .map((r) => ({
        surface: r.surface,
        clicks7d: r.clicks7d,
        impressions7d: r.impressions7d,
        ctr: Number(r.ctr),
        avgPosition: Number(r.avgPosition),
        clicksChange: Number(r.clicksChange),
        presencePct: r.presencePct != null ? Number(r.presencePct) : null,
      }))
      .sort((a, b) => SURFACE_ORDER.indexOf(a.surface) - SURFACE_ORDER.indexOf(b.surface));

    res.json({ websiteId, surfaces });
  } catch (err) {
    req.log.error({ err }, "Failed to get website search surfaces");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/youtube", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const connected = !!website.youtubeChannelId;

    const videos = connected
      ? await db
          .select()
          .from(youtubeVideosTable)
          .where(eq(youtubeVideosTable.websiteId, websiteId))
          .orderBy(desc(youtubeVideosTable.views))
          .limit(10)
      : [];

    res.json({
      websiteId,
      connected,
      channelId: website.youtubeChannelId ?? null,
      subscribers: website.ytSubscribers ?? null,
      views28d: website.ytViews28d ?? null,
      watchHours28d: website.ytWatchHours28d != null ? Number(website.ytWatchHours28d) : null,
      videoCount: website.ytVideos ?? null,
      topVideos: videos.map((v) => ({
        title: v.title,
        views: v.views,
        watchHours: Number(v.watchHours),
        likes: v.likes,
        comments: v.comments,
        impressions: v.impressions,
        ctr: Number(v.ctr),
        publishedAt: v.publishedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get website youtube overview");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/merchant", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });

    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const connected = !!website.merchantCenterId;

    const products = connected
      ? await db
          .select()
          .from(merchantProductsTable)
          .where(eq(merchantProductsTable.websiteId, websiteId))
          .orderBy(desc(merchantProductsTable.impressions7d))
          .limit(25)
      : [];

    res.json({
      websiteId,
      connected,
      merchantCenterId: website.merchantCenterId ?? null,
      productsActive: website.mcProductsActive ?? null,
      productsDisapproved: website.mcProductsDisapproved ?? null,
      productsPending: website.mcProductsPending ?? null,
      shoppingClicks7d: website.mcShoppingClicks7d ?? null,
      shoppingImpressions7d: website.mcShoppingImpressions7d ?? null,
      products: products.map((p) => ({
        title: p.title,
        status: p.status,
        issue: p.issue ?? null,
        price: p.price != null ? Number(p.price) : null,
        clicks7d: p.clicks7d,
        impressions7d: p.impressions7d,
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get website merchant overview");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── YouTube channel / Merchant Center linking ────────────────────────────────

router.put("/websites/:websiteId/youtube-channel", requireAuth, async (req, res) => {
  try {
    if (!["admin", "analyst"].includes(req.userRole ?? "")) {
      res.status(403).json({ error: "Admin or analyst role required" });
      return;
    }
    const websiteId = Number(req.params.websiteId);
    const body = req.body as { channelId?: unknown };
    if (typeof body.channelId !== "string" || !body.channelId.trim()) {
      res.status(400).json({ error: "channelId required" });
      return;
    }
    const channelId = body.channelId.trim();

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db
      .update(websitesTable)
      .set({ youtubeChannelId: channelId })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.youtube_linked",
      entityType: "website",
      entityId: websiteId,
      summary: `Linked YouTube channel ${channelId} to "${website.domain}"`,
      metadata: { channelId },
    });

    res.json({ websiteId, youtubeChannelId: channelId });
  } catch (err) {
    req.log.error({ err }, "Failed to link YouTube channel");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/websites/:websiteId/youtube-channel", requireAuth, async (req, res) => {
  try {
    if (!["admin", "analyst"].includes(req.userRole ?? "")) {
      res.status(403).json({ error: "Admin or analyst role required" });
      return;
    }
    const websiteId = Number(req.params.websiteId);
    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db
      .update(websitesTable)
      .set({ youtubeChannelId: null })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.youtube_unlinked",
      entityType: "website",
      entityId: websiteId,
      summary: `Unlinked YouTube channel from "${website.domain}"`,
      metadata: {},
    });

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to unlink YouTube channel");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/websites/:websiteId/merchant-center", requireAuth, async (req, res) => {
  try {
    if (!["admin", "analyst"].includes(req.userRole ?? "")) {
      res.status(403).json({ error: "Admin or analyst role required" });
      return;
    }
    const websiteId = Number(req.params.websiteId);
    const body = req.body as { merchantId?: unknown };
    if (typeof body.merchantId !== "string" || !body.merchantId.trim()) {
      res.status(400).json({ error: "merchantId required" });
      return;
    }
    const merchantId = body.merchantId.trim();

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db
      .update(websitesTable)
      .set({ merchantCenterId: merchantId })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.merchant_linked",
      entityType: "website",
      entityId: websiteId,
      summary: `Linked Merchant Center account ${merchantId} to "${website.domain}"`,
      metadata: { merchantId },
    });

    res.json({ websiteId, merchantCenterId: merchantId });
  } catch (err) {
    req.log.error({ err }, "Failed to link Merchant Center account");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/websites/:websiteId/merchant-center", requireAuth, async (req, res) => {
  try {
    if (!["admin", "analyst"].includes(req.userRole ?? "")) {
      res.status(403).json({ error: "Admin or analyst role required" });
      return;
    }
    const websiteId = Number(req.params.websiteId);
    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db
      .update(websitesTable)
      .set({ merchantCenterId: null })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.merchant_unlinked",
      entityType: "website",
      entityId: websiteId,
      summary: `Unlinked Merchant Center from "${website.domain}"`,
      metadata: {},
    });

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to unlink Merchant Center account");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Strategy notes ────────────────────────────────────────────────────────────

router.put("/websites/:websiteId/strategy-notes", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const bodySchema = z.object({
      strategyNotes: z.string().max(20000).nullable().optional(),
      instructions: z.string().max(20000).nullable().optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() });
      return;
    }
    const { strategyNotes, instructions } = parsed.data;

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const update: Partial<{ strategyNotes: string | null; instructions: string | null }> = {};
    if (strategyNotes !== undefined) update.strategyNotes = strategyNotes;
    if (instructions !== undefined) update.instructions = instructions;

    const [updated] = await db
      .update(websitesTable)
      .set(update)
      .where(eq(websitesTable.id, websiteId))
      .returning({ strategyNotes: websitesTable.strategyNotes, instructions: websitesTable.instructions });

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.strategy_notes_updated",
      entityType: "website",
      entityId: websiteId,
      summary: `Updated strategy notes for "${website.domain}"`,
      metadata: {},
    });

    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to update strategy notes");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/websites/:websiteId/strategy-notes", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, websiteId),
    });
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db
      .update(websitesTable)
      .set({ strategyNotes: null, instructions: null })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "website.strategy_notes_deleted",
      entityType: "website",
      entityId: websiteId,
      summary: `Cleared strategy notes for "${website.domain}"`,
      metadata: {},
    });

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to clear strategy notes");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
