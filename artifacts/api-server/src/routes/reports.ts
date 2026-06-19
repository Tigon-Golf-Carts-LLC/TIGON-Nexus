import { Router } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import {
  getCompletedWork,
  getPerformanceReport,
  getMarketingReport,
  getPrioritiesReport,
  parseGranularity,
} from "../lib/reportsService";
import { getSerpCostReport } from "../lib/serpService";

const router = Router();

router.get("/reports/serp-cost", requireAuth, async (req, res) => {
  try {
    res.json(await getSerpCostReport());
  } catch (err) {
    req.log.error({ err }, "Failed to build SERP cost report");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/reports/completed-work", requireAuth, async (req, res) => {
  try {
    res.json(await getCompletedWork());
  } catch (err) {
    req.log.error({ err }, "Failed to build completed-work report");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/reports/performance", requireAuth, async (req, res) => {
  try {
    res.json(await getPerformanceReport());
  } catch (err) {
    req.log.error({ err }, "Failed to build performance report");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/reports/marketing", requireAuth, async (req, res) => {
  try {
    const granularity = parseGranularity(req.query.granularity);
    res.json(await getMarketingReport(granularity));
  } catch (err) {
    req.log.error({ err }, "Failed to build marketing report");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/reports/priorities", requireAuth, async (req, res) => {
  try {
    res.json(await getPrioritiesReport());
  } catch (err) {
    req.log.error({ err }, "Failed to build priorities report");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
