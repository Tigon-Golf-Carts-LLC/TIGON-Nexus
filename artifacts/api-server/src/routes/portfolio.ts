import { Router } from "express";
import { db, websitesTable, connectionsTable, websiteSearchSurfacesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import {
  computePortfolioSummary,
  computeMovers,
  computeSearchSurfaces,
} from "../lib/aggregations";

const router = Router();

router.get("/portfolio/summary", requireAuth, async (req, res) => {
  try {
    const websites = await db.select().from(websitesTable);
    const connections = await db.select().from(connectionsTable);
    res.json(computePortfolioSummary(websites, connections));
  } catch (err) {
    req.log.error({ err }, "Failed to get portfolio summary");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/portfolio/movers", requireAuth, async (req, res) => {
  try {
    const websites = await db.select().from(websitesTable);
    res.json(computeMovers(websites));
  } catch (err) {
    req.log.error({ err }, "Failed to get portfolio movers");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/portfolio/search-surfaces", requireAuth, async (req, res) => {
  try {
    const rows = await db.select().from(websiteSearchSurfacesTable);
    res.json({ surfaces: computeSearchSurfaces(rows) });
  } catch (err) {
    req.log.error({ err }, "Failed to get portfolio search surfaces");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
