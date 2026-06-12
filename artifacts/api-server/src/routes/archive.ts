import { Router } from "express";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { getDataArchive } from "../lib/archiveService";
import { runBackup, getBackupOverview } from "../lib/backupService";

const router = Router();

// ── Data archive: retention model per data source ────────────────────────────
router.get("/data-archive", requireAuth, async (req, res) => {
  try {
    const result = await getDataArchive();
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get data archive");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Backup overview (admin) ──────────────────────────────────────────────────
router.get("/backups", requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await getBackupOverview();
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to get backup overview");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Trigger a manual backup (admin) ──────────────────────────────────────────
router.post("/backups/run", requireAuth, requireAdmin, async (req, res) => {
  try {
    void runBackup({
      trigger: "manual",
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
    }).catch((err) =>
      req.log.error({ err }, "Background backup run failed"),
    );
    res.status(202).json({
      message: "Backup started; status refreshes shortly.",
    });
  } catch (err) {
    req.log.error({ err }, "Failed to start backup");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
