import { Router } from "express";
import { db, discoveriesTable, websitesTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { runDiscovery } from "../lib/discoveryEngine";

const router = Router();

type DiscoveryRow = typeof discoveriesTable.$inferSelect;
type WebsiteRow = typeof websitesTable.$inferSelect;

function formatAsset(w: WebsiteRow | null) {
  if (!w) return null;
  return {
    id: w.id,
    domain: w.domain,
    displayName: w.displayName ?? w.domain,
    dataStatus: w.dataStatus ?? "new",
    healthScore: w.healthScore ?? null,
    clicks7d: w.clicks7d ?? 0,
    impressions7d: w.impressions7d ?? 0,
    lastSynced: w.lastSynced?.toISOString() ?? null,
    tags: (w.tags ?? []) as string[],
  };
}

function formatDiscovery(d: DiscoveryRow, w: WebsiteRow | null = null) {
  return {
    id: d.id,
    domain: d.domain,
    source: d.source,
    websiteId: d.websiteId ?? null,
    status: d.status,
    message: d.message ?? null,
    discoveredAt: d.discoveredAt.toISOString(),
    asset: formatAsset(w),
  };
}

router.get("/discoveries", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(discoveriesTable)
      .leftJoin(websitesTable, eq(discoveriesTable.websiteId, websitesTable.id))
      .orderBy(desc(discoveriesTable.discoveredAt))
      .limit(200);

    res.json(rows.map((r) => formatDiscovery(r.discoveries, r.websites)));
  } catch (err) {
    req.log.error({ err }, "Failed to list discoveries");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/discoveries/run", requireAuth, async (req, res) => {
  try {
    if (req.userRole !== "admin") {
      res.status(403).json({ error: "Only admins can run a discovery scan" });
      return;
    }
    const result = await runDiscovery();
    res.status(202).json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to run discovery scan");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/discoveries/:discoveryId", requireAuth, async (req, res) => {
  try {
    const discoveryId = Number(req.params.discoveryId);
    const { status } = req.body as { status: string };

    const valid = ["new", "reviewed", "dismissed", "merged"];
    if (!valid.includes(status)) {
      res.status(400).json({ error: "Invalid status" });
      return;
    }

    const existing = await db.query.discoveriesTable.findFirst({
      where: eq(discoveriesTable.id, discoveryId),
    });
    if (!existing) {
      res.status(404).json({ error: "Discovery not found" });
      return;
    }

    const [updated] = await db
      .update(discoveriesTable)
      .set({ status: status as typeof existing.status })
      .where(eq(discoveriesTable.id, discoveryId))
      .returning();

    // Re-fetch with website join for consistent response shape
    const [joined] = await db
      .select()
      .from(discoveriesTable)
      .leftJoin(websitesTable, eq(discoveriesTable.websiteId, websitesTable.id))
      .where(eq(discoveriesTable.id, updated.id));

    res.json(formatDiscovery(joined.discoveries, joined.websites));
  } catch (err) {
    req.log.error({ err }, "Failed to update discovery");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
