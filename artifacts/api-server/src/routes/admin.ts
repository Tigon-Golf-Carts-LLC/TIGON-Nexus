import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { resetSampleData } from "../lib/maintenanceService";
import { writeAuditLog } from "../lib/auditLog";
import { syncAllSearchSurfaces } from "../lib/searchSurfaceService";

const router = Router();

// ── Remove sample/demo data — clears all website data + seed artifacts (admin) ─
router.post(
  "/admin/reset-sample-data",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const result = await resetSampleData();
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "reset_sample_data",
        entityType: "system",
        summary: `Removed sample data: ${result.deletedWebsites} websites, ${result.deletedSyncJobs} sync jobs, ${result.deletedDiscoveries} discoveries`,
        metadata: { ...result },
      });
      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Failed to reset sample data");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Sync search-surface breakdown from existing website metrics (admin) ──────
router.post(
  "/admin/search-surfaces/sync",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const result = await syncAllSearchSurfaces({ onlyWithData: false });
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "sync_search_surfaces",
        entityType: "system",
        summary: `Search surface sync: ${result.sitesUpdated} sites updated`,
        metadata: { ...result },
      });
      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Failed to sync search surfaces");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

export default router;
