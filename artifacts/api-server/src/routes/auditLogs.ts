import { Router } from "express";
import { db, auditLogsTable } from "@workspace/db";
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";

const router = Router();

function formatAuditLog(l: typeof auditLogsTable.$inferSelect) {
  return {
    id: l.id,
    actorUserId: l.actorUserId ?? null,
    actorEmail: l.actorEmail ?? null,
    action: l.action,
    entityType: l.entityType,
    entityId: l.entityId ?? null,
    summary: l.summary,
    metadata: l.metadata ?? null,
    createdAt: l.createdAt.toISOString(),
  };
}

router.get("/audit-logs", requireAuth, requireAdmin, async (req, res) => {
  try {
    const { action, entityType, from, to } = req.query as {
      action?: string;
      entityType?: string;
      from?: string;
      to?: string;
    };
    const limit = Math.min(Number(req.query.limit) || 200, 1000);

    const conditions: SQL[] = [];
    if (action) conditions.push(eq(auditLogsTable.action, action));
    if (entityType) conditions.push(eq(auditLogsTable.entityType, entityType));
    if (from) {
      const d = new Date(from);
      if (!isNaN(d.getTime())) conditions.push(gte(auditLogsTable.createdAt, d));
    }
    if (to) {
      const d = new Date(to);
      if (!isNaN(d.getTime())) conditions.push(lte(auditLogsTable.createdAt, d));
    }

    const logs = await db
      .select()
      .from(auditLogsTable)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(auditLogsTable.createdAt))
      .limit(limit);

    res.json(logs.map(formatAuditLog));
  } catch (err) {
    req.log.error({ err }, "Failed to list audit logs");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
