import { Router } from "express";
import { db, websitesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, requireAnalyst, requireAdmin } from "../middlewares/requireAuth";
import { UpdateTechnicalConfigBody } from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import {
  getTechnicalHealth,
  getTechnicalConfig,
  upsertTechnicalConfig,
  getPortfolioIssues,
  runTechnicalCrawl,
  countTechnicalCrawlTargets,
} from "../lib/technicalSeoService";
import { simulatedDataEnabled, SIMULATED_DISABLED_MESSAGE } from "../lib/featureFlags";

const router = Router();

async function findWebsite(websiteId: number) {
  return db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
}

// ── Per-site technical health ────────────────────────────────────────────────
router.get("/websites/:websiteId/technical", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const health = await getTechnicalHealth(websiteId);
    if (!health) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(health);
  } catch (err) {
    req.log.error({ err }, "Failed to get technical health");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Technical crawl config ───────────────────────────────────────────────────
router.get("/websites/:websiteId/technical-config", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const config = await getTechnicalConfig(websiteId);
    if (!config) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(config);
  } catch (err) {
    req.log.error({ err }, "Failed to get technical config");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put(
  "/websites/:websiteId/technical-config",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      const parsed = UpdateTechnicalConfigBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }
      await upsertTechnicalConfig(
        websiteId,
        {
          crawlDepth: parsed.data.crawlDepth,
          crawlRatePerMin: parsed.data.crawlRatePerMin,
          enabled: parsed.data.enabled,
        },
        req.userId ?? null,
      );
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "technical.config_update",
        entityType: "website",
        entityId: websiteId,
        summary: `Updated technical crawl config for ${website.domain}`,
        metadata: {
          crawlDepth: parsed.data.crawlDepth,
          crawlRatePerMin: parsed.data.crawlRatePerMin,
          enabled: parsed.data.enabled,
        },
      });
      const config = await getTechnicalConfig(websiteId);
      res.json(config);
    } catch (err) {
      req.log.error({ err }, "Failed to update technical config");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Portfolio-wide issues ────────────────────────────────────────────────────
router.get("/technical/issues", requireAuth, async (req, res) => {
  try {
    const severity = typeof req.query.severity === "string" ? req.query.severity : undefined;
    const issueType = typeof req.query.issueType === "string" ? req.query.issueType : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const issues = await getPortfolioIssues({ severity, issueType, search });
    res.json(issues);
  } catch (err) {
    req.log.error({ err }, "Failed to list technical issues");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Manual crawl trigger (admin) ─────────────────────────────────────────────
router.post("/technical/run-crawl", requireAuth, requireAdmin, async (req, res) => {
  try {
    if (!simulatedDataEnabled()) {
      res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
      return;
    }
    // The crawl is rate-limited (crawlRatePerMin) and can span minutes across the
    // fleet, so run it in the background and return the planned target count now.
    const planned = await countTechnicalCrawlTargets(true);
    void runTechnicalCrawl({
      force: true,
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      triggeredBy: "manual",
    }).catch((err) => req.log.error({ err }, "Background technical crawl failed"));
    res.status(202).json({
      sitesCrawled: planned,
      findingsWritten: 0,
      message: `Technical crawl started for ${planned} site(s); results populate as pages are crawled.`,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to run technical crawl");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
