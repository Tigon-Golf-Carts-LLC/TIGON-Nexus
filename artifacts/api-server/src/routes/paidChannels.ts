import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import {
  getPaidPerformance,
  getWebsitePaidPerformance,
  getCallConversions,
  runPaidIngestion,
  paidChannelsSourceConfigured,
  type PaidPeriod,
} from "../lib/paidChannelsService";
import { simulatedDataEnabled, SIMULATED_DISABLED_MESSAGE } from "../lib/featureFlags";

const router = Router();

function parsePeriod(raw: unknown): PaidPeriod {
  return raw === "7d" || raw === "30d" || raw === "90d" || raw === "all"
    ? raw
    : "30d";
}

// ── Portfolio paid performance ───────────────────────────────────────────────
router.get("/paid-performance", requireAuth, async (req, res) => {
  try {
    const period = parsePeriod(req.query.period);
    const result = await getPaidPerformance({ period });
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get paid performance");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Per-site paid performance (30d) ──────────────────────────────────────────
router.get("/websites/:websiteId/paid-performance", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    if (!Number.isInteger(websiteId) || websiteId <= 0) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    const result = await getWebsitePaidPerformance(websiteId, "30d");
    if (!result) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get website paid performance");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Call conversions (portfolio or per-site via websiteId query) ──────────────
router.get("/call-conversions", requireAuth, async (req, res) => {
  try {
    const period = parsePeriod(req.query.period);
    const rawWebsiteId = req.query.websiteId;
    let websiteId: number | undefined;
    if (rawWebsiteId != null && rawWebsiteId !== "") {
      const parsed = Number(rawWebsiteId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        res.status(400).json({ error: "Invalid websiteId" });
        return;
      }
      websiteId = parsed;
    }
    const result = await getCallConversions({ period, websiteId });
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get call conversions");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Manual ingestion (admin) ─────────────────────────────────────────────────
router.post(
  "/paid-channels/run-ingestion",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      if (!paidChannelsSourceConfigured() && !simulatedDataEnabled()) {
        res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
        return;
      }
      void runPaidIngestion({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        triggeredBy: "manual",
      }).catch((err) =>
        req.log.error({ err }, "Background paid ingestion failed"),
      );
      res.status(202).json({
        sitesIngested: 0,
        message: "Paid ingestion started; data refreshes shortly.",
      });
    } catch (err) {
      req.log.error({ err }, "Failed to run paid ingestion");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

export default router;
