import { Router } from "express";
import { db, globalCompetitorsTable, type GlobalCompetitor } from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { requireAuth, requireAnalyst } from "../middlewares/requireAuth";
import { AddGlobalCompetitorBody, UpdateGlobalCompetitorBody } from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

function formatCompetitor(c: GlobalCompetitor) {
  return {
    id: c.id,
    name: c.name,
    url: c.url,
    location: c.location ?? null,
    state: c.state ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}

// Normalize a pasted URL so the list stays tidy ("example.com" → "https://example.com").
function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

router.get("/global-competitors", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(globalCompetitorsTable)
      .orderBy(asc(globalCompetitorsTable.name));
    res.json(rows.map(formatCompetitor));
  } catch (err) {
    req.log.error({ err }, "Failed to list global competitors");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/global-competitors", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const parsed = AddGlobalCompetitorBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    const { name, url, location, state } = parsed.data;

    const [created] = await db
      .insert(globalCompetitorsTable)
      .values({
        name: name.trim(),
        url: normalizeUrl(url),
        location: location?.trim() || null,
        state: state?.trim() || null,
        createdByUserId: req.userId ?? null,
      })
      .returning();

    await writeAuditLog({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      action: "global_competitor.add",
      entityType: "global_competitor",
      entityId: created.id,
      summary: `Added global competitor "${created.name}" (${created.url})`,
      metadata: { name: created.name, url: created.url, state: created.state },
    });

    res.status(201).json(formatCompetitor(created));
  } catch (err) {
    req.log.error({ err }, "Failed to add global competitor");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch(
  "/global-competitors/:competitorId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const competitorId = Number(req.params.competitorId);
      const parsed = UpdateGlobalCompetitorBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }

      const existing = await db.query.globalCompetitorsTable.findFirst({
        where: eq(globalCompetitorsTable.id, competitorId),
      });
      if (!existing) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }

      const patch: Partial<typeof globalCompetitorsTable.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
      if (parsed.data.url !== undefined) patch.url = normalizeUrl(parsed.data.url);
      if (parsed.data.location !== undefined) patch.location = parsed.data.location?.trim() || null;
      if (parsed.data.state !== undefined) patch.state = parsed.data.state?.trim() || null;

      const [updated] = await db
        .update(globalCompetitorsTable)
        .set(patch)
        .where(eq(globalCompetitorsTable.id, competitorId))
        .returning();

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "global_competitor.update",
        entityType: "global_competitor",
        entityId: competitorId,
        summary: `Updated global competitor "${updated.name}"`,
        metadata: { patch: parsed.data },
      });

      res.json(formatCompetitor(updated));
    } catch (err) {
      req.log.error({ err }, "Failed to update global competitor");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.delete(
  "/global-competitors/:competitorId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const competitorId = Number(req.params.competitorId);
      const existing = await db.query.globalCompetitorsTable.findFirst({
        where: eq(globalCompetitorsTable.id, competitorId),
      });
      if (!existing) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }

      await db.delete(globalCompetitorsTable).where(eq(globalCompetitorsTable.id, competitorId));

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "global_competitor.delete",
        entityType: "global_competitor",
        entityId: competitorId,
        summary: `Removed global competitor "${existing.name}"`,
        metadata: { name: existing.name, url: existing.url },
      });

      res.status(204).send();
    } catch (err) {
      req.log.error({ err }, "Failed to delete global competitor");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

export default router;
