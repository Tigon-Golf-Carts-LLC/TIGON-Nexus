import { Router } from "express";
import { db, dataSourceSettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { UpdateDataSourceBody } from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

function formatDataSource(s: typeof dataSourceSettingsTable.$inferSelect) {
  return {
    id: s.id,
    source: s.source,
    label: s.label,
    syncFrequency: s.syncFrequency,
    enabled: s.enabled,
    lastSyncAt: s.lastSyncAt?.toISOString() ?? null,
    quotaUsed: s.quotaUsed,
    quotaLimit: s.quotaLimit,
    quotaResetAt: s.quotaResetAt?.toISOString() ?? null,
    updatedAt: s.updatedAt.toISOString(),
  };
}

router.get("/data-sources", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(dataSourceSettingsTable)
      .orderBy(dataSourceSettingsTable.label);
    res.json(rows.map(formatDataSource));
  } catch (err) {
    req.log.error({ err }, "Failed to list data sources");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/data-sources/:source", requireAuth, requireAdmin, async (req, res) => {
  try {
    const source = String(req.params.source);
    const parsed = UpdateDataSourceBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.issues });
      return;
    }
    const body = parsed.data;

    const existing = await db.query.dataSourceSettingsTable.findFirst({
      where: eq(dataSourceSettingsTable.source, source),
    });
    if (!existing) {
      res.status(404).json({ error: "Data source not found" });
      return;
    }

    const update: Partial<typeof dataSourceSettingsTable.$inferInsert> = {
      updatedAt: new Date(),
      updatedByUserId: req.userId ?? null,
    };
    if (body.syncFrequency !== undefined) update.syncFrequency = body.syncFrequency;
    if (body.enabled !== undefined) update.enabled = body.enabled;

    const [updated] = await db
      .update(dataSourceSettingsTable)
      .set(update)
      .where(eq(dataSourceSettingsTable.source, source))
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "data_source.updated",
      entityType: "data_source",
      entityId: source,
      summary: `Updated sync settings for ${updated.label}`,
      metadata: { syncFrequency: updated.syncFrequency, enabled: updated.enabled },
    });

    res.json(formatDataSource(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to update data source");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
