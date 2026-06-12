import { Router } from "express";
import { db, syncJobsTable } from "@workspace/db";
import { desc } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";
import { runCriticalChecks } from "../lib/alertService";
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

    // Simulate async sync job starting
    const jobId = job.id;
    const actor = { userId: req.userId, email: req.userEmail };
    setTimeout(async () => {
      try {
        const { eq } = await import("drizzle-orm");
        await db
          .update(syncJobsTable)
          .set({ status: "running", progress: 10 })
          .where(eq(syncJobsTable.id, jobId));
        // Simulate completion shortly after, then run critical alert checks.
        setTimeout(async () => {
          try {
            await db
              .update(syncJobsTable)
              .set({ status: "completed", progress: 100, completedAt: new Date() })
              .where(eq(syncJobsTable.id, jobId));
            await runCriticalChecks({ triggeredBy: "sync", actor });
          } catch (err) {
            logger.error({ err, jobId }, "Post-sync critical checks failed");
          }
        }, 1500);
      } catch (err) {
        logger.error({ err, jobId }, "Sync job simulation failed");
      }
    }, 500);

    res.status(202).json(formatSyncJob(job));
  } catch (err) {
    req.log.error({ err }, "Failed to trigger sync");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
