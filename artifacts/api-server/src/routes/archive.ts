import { Router } from "express";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { getDataArchive } from "../lib/archiveService";
import {
  runBackup,
  getBackupOverview,
  getBackupFile,
  verifyBackup,
  restoreBackupCheck,
  runScheduledIntegrityCheck,
  setIntegrityCadence,
  getIntegrityHistory,
  streamIntegrityHistoryCsv,
  INTEGRITY_CADENCES,
  INTEGRITY_OUTCOMES,
  BackupError,
  type IntegrityCadence,
  type IntegrityOutcome,
} from "../lib/backupService";

const router = Router();

function parseId(raw: string | string[] | undefined): number | null {
  if (typeof raw !== "string") return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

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

// ── Download a backup dump file (admin) ──────────────────────────────────────
router.get("/backups/:id/download", requireAuth, requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid backup id" });
    return;
  }
  try {
    const { filePath, fileName } = await getBackupFile(id);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName.replace(/"/g, "")}"`,
    );
    const stream = createReadStream(filePath);
    stream.on("error", (err) => {
      req.log.error({ err, id }, "Failed to stream backup file");
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to read backup file" });
      } else {
        res.destroy(err);
      }
    });
    stream.pipe(res);
  } catch (err) {
    if (err instanceof BackupError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    req.log.error({ err, id }, "Failed to download backup");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Re-verify a backup's archive (admin) ─────────────────────────────────────
router.post("/backups/:id/verify", requireAuth, requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid backup id" });
    return;
  }
  try {
    const result = await verifyBackup(id, {
      userId: req.userId ?? null,
      email: req.userEmail ?? null,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof BackupError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    req.log.error({ err, id }, "Failed to verify backup");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Set the integrity-check cadence (admin) ──────────────────────────────────
router.patch(
  "/backups/integrity-schedule",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const cadence = (req.body as { cadence?: unknown })?.cadence;
      if (
        typeof cadence !== "string" ||
        !(INTEGRITY_CADENCES as readonly string[]).includes(cadence)
      ) {
        res.status(400).json({
          error: `Invalid cadence; expected one of: ${INTEGRITY_CADENCES.join(", ")}`,
        });
        return;
      }
      const saved = await setIntegrityCadence(cadence as IntegrityCadence, {
        userId: req.userId ?? null,
        email: req.userEmail ?? null,
      });
      res.json({ cadence: saved });
    } catch (err) {
      req.log.error({ err }, "Failed to set integrity cadence");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Run the scheduled integrity check on the newest backup now (admin) ────────
router.post("/backups/integrity-check", requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await runScheduledIntegrityCheck({
      triggeredBy: "manual",
      actor: { userId: req.userId ?? null, email: req.userEmail ?? null },
    });
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to run scheduled integrity check");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Streaming CSV export of the full integrity-check history (admin) ─────────
router.get(
  "/backups/integrity-history/export",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const outcomeRaw = req.query.outcome;
      let outcome: IntegrityOutcome | null = null;
      if (typeof outcomeRaw === "string" && outcomeRaw !== "") {
        if (!(INTEGRITY_OUTCOMES as readonly string[]).includes(outcomeRaw)) {
          res.status(400).json({
            error: `Invalid outcome; expected one of: ${INTEGRITY_OUTCOMES.join(", ")}`,
          });
          return;
        }
        outcome = outcomeRaw as IntegrityOutcome;
      }

      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="integrity-check-history-${stamp}.csv"`,
      );

      const generator = streamIntegrityHistoryCsv({
        from: parseDateParam(req.query.from as string | string[] | undefined),
        to: parseDateParam(req.query.to as string | string[] | undefined),
        outcome,
      });

      const readable = Readable.from(generator, { objectMode: false });

      readable.on("error", (err) => {
        req.log.error({ err }, "Error streaming integrity-history CSV");
        if (!res.headersSent) {
          res.status(500).json({ error: "Stream failed" });
        } else {
          res.destroy(err);
        }
      });

      readable.pipe(res);
    } catch (err) {
      req.log.error({ err }, "Failed to start integrity-history export stream");
      if (!res.headersSent) {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  },
);

// ── Full searchable integrity-check history (admin) ──────────────────────────
function parseDateParam(raw: string | string[] | undefined): Date | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

const INVALID = Symbol("invalid-page-param");

// Parses an optional non-negative integer query param. Returns null when
// absent, the clamped/validated number when valid, or INVALID when malformed
// or out of range so the caller can respond 400.
function parsePageInt(
  raw: unknown,
  bounds: { min: number; max?: number },
): number | null | typeof INVALID {
  if (raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return INVALID;
  const n = Number(raw);
  if (!Number.isInteger(n)) return INVALID;
  if (n < bounds.min) return INVALID;
  if (bounds.max !== undefined && n > bounds.max) return INVALID;
  return n;
}

router.get(
  "/backups/integrity-history",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const outcomeRaw = req.query.outcome;
      let outcome: IntegrityOutcome | null = null;
      if (typeof outcomeRaw === "string" && outcomeRaw !== "") {
        if (!(INTEGRITY_OUTCOMES as readonly string[]).includes(outcomeRaw)) {
          res.status(400).json({
            error: `Invalid outcome; expected one of: ${INTEGRITY_OUTCOMES.join(", ")}`,
          });
          return;
        }
        outcome = outcomeRaw as IntegrityOutcome;
      }

      const limit = parsePageInt(req.query.limit, { min: 1, max: 500 });
      if (limit === INVALID) {
        res.status(400).json({ error: "Invalid limit; expected an integer 1–500" });
        return;
      }
      const offset = parsePageInt(req.query.offset, { min: 0 });
      if (offset === INVALID) {
        res.status(400).json({ error: "Invalid offset; expected a non-negative integer" });
        return;
      }

      const result = await getIntegrityHistory({
        from: parseDateParam(req.query.from as string | string[] | undefined),
        to: parseDateParam(req.query.to as string | string[] | undefined),
        outcome,
        limit,
        offset,
      });
      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Failed to get integrity history");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Restore a backup into a scratch DB and compare row counts (admin) ─────────
router.post("/backups/:id/restore-check", requireAuth, requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  if (id == null) {
    res.status(400).json({ error: "Invalid backup id" });
    return;
  }
  try {
    const result = await restoreBackupCheck(id, {
      userId: req.userId ?? null,
      email: req.userEmail ?? null,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof BackupError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    req.log.error({ err, id }, "Failed to run restore check");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
