import { Router } from "express";
import { db, websitesTable, connectionsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.get("/portfolio/summary", requireAuth, async (req, res) => {
  try {
    const websites = await db.select().from(websitesTable);
    const connections = await db.select().from(connectionsTable);

    const totalClicks7d = websites.reduce((sum, w) => sum + w.clicks7d, 0);
    const totalImpressions7d = websites.reduce((sum, w) => sum + w.impressions7d, 0);
    const totalSessions7d = websites.reduce((sum, w) => sum + (w.sessions7d ?? 0), 0);
    const starredWebsites = websites.filter((w) => w.starred).length;
    const activeConnections = connections.filter((c) => c.status === "connected").length;
    const newWebsites = websites.filter((w) => w.dataStatus === "new").length;

    const avgCtr7d =
      totalImpressions7d > 0 ? (totalClicks7d / totalImpressions7d) * 100 : 0;

    const avgPosition7d =
      websites.length > 0
        ? websites.reduce((sum, w) => sum + Number(w.avgPosition7d), 0) / websites.length
        : 0;

    const clicksChange =
      websites.length > 0
        ? websites.reduce((sum, w) => sum + Number(w.clicksChange), 0) / websites.length
        : 0;

    const impressionsChange =
      websites.length > 0
        ? websites.reduce((sum, w) => sum + Number(w.impressionsChange), 0) / websites.length
        : 0;

    const sessionsChange =
      websites.length > 0
        ? websites.reduce((sum, w) => sum + Number(w.sessionsChange ?? 0), 0) / websites.length
        : 0;

    const statusCounts = websites.reduce(
      (acc, w) => {
        acc[w.dataStatus] = (acc[w.dataStatus] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    res.json({
      totalWebsites: websites.length,
      starredWebsites,
      totalClicks7d,
      totalImpressions7d,
      avgCtr7d,
      avgPosition7d,
      totalSessions7d,
      clicksChange,
      impressionsChange,
      sessionsChange,
      websitesByStatus: statusCounts,
      activeConnections,
      newWebsitesDiscovered: newWebsites,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get portfolio summary");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/portfolio/movers", requireAuth, async (req, res) => {
  try {
    const websites = await db.select().from(websitesTable);

    const sorted = [...websites].sort((a, b) => Number(b.clicksChange) - Number(a.clicksChange));

    const gainers = sorted
      .filter((w) => Number(w.clicksChange) > 0)
      .slice(0, 5)
      .map((w) => ({
        websiteId: w.id,
        domain: w.domain,
        clicksChange: Number(w.clicksChange),
        clicks7d: w.clicks7d,
        clicks14d: Math.round(w.clicks7d / (1 + Number(w.clicksChange) / 100)),
        impressionsChange: Number(w.impressionsChange),
      }));

    const losers = sorted
      .filter((w) => Number(w.clicksChange) < 0)
      .reverse()
      .slice(0, 5)
      .map((w) => ({
        websiteId: w.id,
        domain: w.domain,
        clicksChange: Number(w.clicksChange),
        clicks7d: w.clicks7d,
        clicks14d: Math.round(w.clicks7d / (1 + Number(w.clicksChange) / 100)),
        impressionsChange: Number(w.impressionsChange),
      }));

    res.json({ gainers, losers });
  } catch (err) {
    req.log.error({ err }, "Failed to get portfolio movers");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
