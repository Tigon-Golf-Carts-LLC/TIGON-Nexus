import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import {
  getLocalReputation,
  listReviews,
  draftResponse,
  approveAndPostResponse,
  runReviewsIngestion,
  ReviewNotFoundError,
  ResponseGateError,
  type ReviewPeriod,
} from "../lib/reviewsService";
import { simulatedDataEnabled, SIMULATED_DISABLED_MESSAGE } from "../lib/featureFlags";

const router = Router();

function parsePeriod(raw: unknown): ReviewPeriod {
  return raw === "7d" || raw === "30d" || raw === "90d" || raw === "all"
    ? raw
    : "90d";
}

// ── Local reputation overview ────────────────────────────────────────────────
router.get("/local-reputation", requireAuth, async (req, res) => {
  try {
    const period = parsePeriod(req.query.period);
    const result = await getLocalReputation({ period });
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get local reputation");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Review feed ──────────────────────────────────────────────────────────────
router.get("/reviews", requireAuth, async (req, res) => {
  try {
    const period = req.query.period ? parsePeriod(req.query.period) : undefined;
    const rawLocationId = req.query.locationId;
    let locationId: number | undefined;
    if (rawLocationId != null && rawLocationId !== "") {
      const parsed = Number(rawLocationId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        res.status(400).json({ error: "Invalid locationId" });
        return;
      }
      locationId = parsed;
    }
    const rawStatus = req.query.status;
    const status =
      rawStatus === "unanswered" || rawStatus === "answered" || rawStatus === "negative"
        ? rawStatus
        : undefined;
    const reviews = await listReviews({ locationId, status, period });
    res.json({ reviews });
  } catch (err) {
    req.log.error({ err }, "Failed to list reviews");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── AI draft response (does NOT post) ────────────────────────────────────────
router.post("/reviews/:id/draft-response", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid review id" });
      return;
    }
    const result = await draftResponse(id, {
      userId: req.userId ?? null,
      email: req.userEmail ?? null,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof ReviewNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof ResponseGateError) {
      res.status(409).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to draft review response");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Approve & post (human-approval gate; never auto-posts) ────────────────────
router.post("/reviews/:id/approve-response", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid review id" });
      return;
    }
    const editedText =
      typeof req.body?.editedText === "string" ? req.body.editedText : undefined;
    const result = await approveAndPostResponse(
      id,
      { userId: req.userId ?? null, email: req.userEmail ?? null },
      editedText,
    );
    res.json(result);
  } catch (err) {
    if (err instanceof ReviewNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof ResponseGateError) {
      res.status(409).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to approve review response");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Manual ingestion (admin) ─────────────────────────────────────────────────
router.post(
  "/reviews/run-ingestion",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      if (!simulatedDataEnabled()) {
        res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
        return;
      }
      void runReviewsIngestion({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        triggeredBy: "manual",
      }).catch((err) =>
        req.log.error({ err }, "Background reviews ingestion failed"),
      );
      res.status(202).json({
        locationsIngested: 0,
        newReviews: 0,
        alertsRaised: 0,
        message: "Reviews ingestion started; data refreshes shortly.",
      });
    } catch (err) {
      req.log.error({ err }, "Failed to run reviews ingestion");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

export default router;
