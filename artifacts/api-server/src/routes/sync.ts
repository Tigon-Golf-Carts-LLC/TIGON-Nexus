import { Router } from "express";
import { db, syncJobsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";
import { runCriticalChecks, runSerpKeywordMovementAlerts } from "../lib/alertService";
import {
  runGscIngestion,
  runGa4Ingestion,
  runCloudflareIngestion,
} from "../lib/ingestionService";
import { logger } from "../lib/logger";

const router = Router();

function formatSyncJob(j: typeof syncJobsTable.$inferSelect) {
  return {
    id: j.id,
    source: j.source,
    connectionId: j.connectionId ?? null,
    status: j.status,
    progress: j.progress ?? null,
    propertiesSynced: j.propertiesSynced ?? null,
    newPropertiesFound: j.newPropertiesFound ?? null,
    errorMessage: j.errorMessage ?? null,
    startedAt: j.startedAt.toISOString(),
    completedAt: j.completedAt?.toISOString() ?? null,
  };
}

router.get("/sync/status", requireAuth, async (req, res) => {
  try {
    const jobs = await db
      .select()
      .from(syncJobsTable)
      .orderBy(desc(syncJobsTable.startedAt))
      .limit(50);

    res.json(jobs.map(formatSyncJob));
  } catch (err) {
    req.log.error({ err }, "Failed to get sync status");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/sync/trigger", requireAuth, async (req, res) => {
  try {
    const { source } = req.body as { source: string; connectionId?: number };

    const validSources = ["google_search_console", "google_analytics", "cloudflare", "bing", "yandex", "all"];
    if (!validSources.includes(source)) {
      res.status(400).json({ error: "Invalid source" });
      return;
    }

    const [job] = await db
      .insert(syncJobsTable)
      .values({
        source,
        status: "pending",
        startedAt: new Date(),
      })
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "sync.triggered",
      entityType: "sync_job",
      entityId: job.id,
      summary: `Triggered manual sync for ${source.replace(/_/g, " ")}`,
      metadata: { source },
    });

    const jobId = job.id;
    const actor = { userId: req.userId, email: req.userEmail };

    const failJob = async (err: unknown, label: string) => {
      logger.error({ err, jobId }, `Sync ${label} ingestion failed`);
      await db
        .update(syncJobsTable)
        .set({
          status: "failed",
          errorMessage:
            err instanceof Error ? err.message : "Ingestion failed",
          completedAt: new Date(),
        })
        .where(eq(syncJobsTable.id, jobId))
        .catch(() => {});
    };

    if (source === "google_search_console") {
      // Real Google Search Console ingestion runs in the background; it updates
      // this job to running → completed and writes real metrics to the websites.
      void runGscIngestion({ jobId })
        .then(() =>
          Promise.all([
            runCriticalChecks({ triggeredBy: "sync", actor }),
            runSerpKeywordMovementAlerts({ triggeredBy: "sync", actor }),
          ]),
        )
        .catch((err) => failJob(err, "GSC"));
    } else if (source === "google_analytics") {
      void runGa4Ingestion({ jobId }).catch((err) => failJob(err, "GA4"));
    } else if (source === "cloudflare") {
      void runCloudflareIngestion({ jobId }).catch((err) =>
        failJob(err, "Cloudflare"),
      );
    } else if (source === "all") {
      // Run every wired real ingestion sequentially against this one job, then
      // re-run critical checks and keyword movement alerts. Each call flips the
      // job back to running; the last to finish leaves it completed.
      void (async () => {
        await runGscIngestion({ jobId });
        await runGa4Ingestion({ jobId });
        await runCloudflareIngestion({ jobId });
        await Promise.all([
          runCriticalChecks({ triggeredBy: "sync", actor }),
          runSerpKeywordMovementAlerts({ triggeredBy: "sync", actor }),
        ]);
      })().catch((err) => failJob(err, "portfolio"));
    } else {
      // No live ingestion is wired for this source yet (Bing / Yandex).
      // Complete the job honestly with zero properties synced rather than
      // faking progress.
      await db
        .update(syncJobsTable)
        .set({
          status: "completed",
          progress: 100,
          propertiesSynced: 0,
          completedAt: new Date(),
        })
        .where(eq(syncJobsTable.id, jobId));
    }

    res.status(202).json(formatSyncJob(job));
  } catch (err) {
    req.log.error({ err }, "Failed to trigger sync");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
