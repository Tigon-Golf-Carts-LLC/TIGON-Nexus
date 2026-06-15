import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import {
  getAiVisibility,
  getPortfolioAiVisibility,
  runAiVisibilityChecks,
} from "../lib/aiVisibilityService";
import { simulatedDataEnabled, SIMULATED_DISABLED_MESSAGE } from "../lib/featureFlags";

const router = Router();

// ── Portfolio AI visibility ──────────────────────────────────────────────────
router.get("/ai-visibility", requireAuth, async (req, res) => {
  try {
    const portfolio = await getPortfolioAiVisibility();
    res.json(portfolio);
  } catch (err) {
    req.log.error({ err }, "Failed to get AI visibility portfolio");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Per-site AI visibility ───────────────────────────────────────────────────
router.get("/websites/:websiteId/ai-visibility", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    if (!Number.isInteger(websiteId) || websiteId <= 0) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    const detail = await getAiVisibility(websiteId);
    if (!detail) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(detail);
  } catch (err) {
    req.log.error({ err }, "Failed to get AI visibility detail");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Manual run (admin) ───────────────────────────────────────────────────────
router.post("/ai-visibility/run-checks", requireAuth, requireAdmin, async (req, res) => {
  try {
    if (!simulatedDataEnabled()) {
      res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
      return;
    }
    void runAiVisibilityChecks({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      triggeredBy: "manual",
    }).catch((err) => req.log.error({ err }, "Background AI visibility run failed"));
    res.status(202).json({
      sitesChecked: 0,
      message: "AI-visibility checks started; scores refresh shortly.",
    });
  } catch (err) {
    req.log.error({ err }, "Failed to run AI visibility checks");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
