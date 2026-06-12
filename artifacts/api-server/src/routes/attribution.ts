import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { SetUtmSettingsBody } from "@workspace/api-zod";
import {
  getPostAttribution,
  regenerateAllAttribution,
  type AttributionPeriod,
} from "../lib/attributionService";
import { getUtmSettings, saveUtmSettings } from "../lib/utm";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

const PERIODS: AttributionPeriod[] = ["7d", "30d", "90d", "all"];

router.get("/attribution", requireAuth, async (req, res) => {
  try {
    const rawPeriod = req.query.period ? String(req.query.period) : "30d";
    const period = (PERIODS.includes(rawPeriod as AttributionPeriod)
      ? rawPeriod
      : "30d") as AttributionPeriod;
    const platform = req.query.platform ? String(req.query.platform) : null;
    const report = await getPostAttribution({ period, platform });
    res.json(report);
  } catch (err) {
    req.log.error({ err }, "Failed to load attribution report");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post(
  "/attribution/regenerate",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const rowsWritten = await regenerateAllAttribution();
      await writeAuditLog({
        actorUserId: req.userId,
        actorEmail: req.userEmail,
        action: "attribution.regenerated",
        entityType: "social_post",
        entityId: null,
        summary: `Regenerated UTM attribution (${rowsWritten} rows)`,
      });
      res.json({ rowsWritten });
    } catch (err) {
      req.log.error({ err }, "Failed to regenerate attribution");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.get("/settings/utm", requireAuth, async (req, res) => {
  try {
    res.json(await getUtmSettings());
  } catch (err) {
    req.log.error({ err }, "Failed to load UTM settings");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/settings/utm", requireAuth, requireAdmin, async (req, res) => {
  try {
    const body = SetUtmSettingsBody.parse(req.body);
    const settings = await saveUtmSettings(
      {
        medium: body.medium,
        defaultCampaign: body.defaultCampaign,
        sourceMap: body.sourceMap,
      },
      req.userId ?? null,
    );
    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "settings.utm_updated",
      entityType: "data_source",
      entityId: null,
      summary: "Updated UTM naming conventions",
    });
    res.json(settings);
  } catch (err) {
    req.log.error({ err }, "Failed to save UTM settings");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
