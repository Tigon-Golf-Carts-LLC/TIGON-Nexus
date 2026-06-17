import { Router } from "express";
import { db, assetReviewsTable, websitesTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import {
  MarkAssetReviewedBody,
  MarkAssetsReviewedBulkBody,
} from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

type AssetReviewRow = typeof assetReviewsTable.$inferSelect;

function formatReview(r: AssetReviewRow) {
  return {
    id: r.id,
    websiteId: r.websiteId,
    reviewedBy: r.reviewedBy ?? null,
    reviewedAt: r.reviewedAt.toISOString(),
  };
}

router.get("/asset-reviews", requireAuth, async (req, res) => {
  try {
    const rows = await db.select().from(assetReviewsTable);
    res.json(rows.map(formatReview));
  } catch (err) {
    req.log.error({ err }, "Failed to list asset reviews");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/asset-reviews", requireAuth, async (req, res) => {
  try {
    const parsed = MarkAssetReviewedBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }
    const body = parsed.data;

    const site = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, body.websiteId),
    });
    if (!site) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const reviewedBy = req.userEmail ?? null;
    const [row] = await db
      .insert(assetReviewsTable)
      .values({ websiteId: body.websiteId, reviewedBy, reviewedAt: new Date() })
      .onConflictDoUpdate({
        target: assetReviewsTable.websiteId,
        set: { reviewedBy, reviewedAt: new Date() },
      })
      .returning();

    await writeAuditLog({
      entityType: "data_source",
      entityId: String(body.websiteId),
      action: "asset_reviewed",
      actorEmail: req.userEmail,
      summary: `Marked ${site.domain} reviewed & fixed`,
    }).catch(() => {});

    res.json(formatReview(row));
  } catch (err) {
    req.log.error({ err }, "Failed to mark asset reviewed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/asset-reviews/bulk", requireAuth, async (req, res) => {
  try {
    const parsed = MarkAssetsReviewedBulkBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }
    const body = parsed.data;
    const ids = Array.from(new Set(body.websiteIds));
    if (ids.length === 0) {
      res.json([]);
      return;
    }

    const sites = await db
      .select({ id: websitesTable.id })
      .from(websitesTable)
      .where(inArray(websitesTable.id, ids));
    const validIds = sites.map((s) => s.id);
    if (validIds.length === 0) {
      res.json([]);
      return;
    }

    const reviewedBy = req.userEmail ?? null;
    const now = new Date();
    const rows = await db
      .insert(assetReviewsTable)
      .values(validIds.map((id) => ({ websiteId: id, reviewedBy, reviewedAt: now })))
      .onConflictDoUpdate({
        target: assetReviewsTable.websiteId,
        set: { reviewedBy, reviewedAt: now },
      })
      .returning();

    await writeAuditLog({
      entityType: "data_source",
      entityId: validIds.join(","),
      action: "asset_reviewed_bulk",
      actorEmail: req.userEmail,
      summary: `Marked ${validIds.length} asset(s) reviewed & fixed`,
    }).catch(() => {});

    res.json(rows.map(formatReview));
  } catch (err) {
    req.log.error({ err }, "Failed to bulk mark assets reviewed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/asset-reviews/:websiteId", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    if (Number.isNaN(websiteId)) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    await db
      .delete(assetReviewsTable)
      .where(eq(assetReviewsTable.websiteId, websiteId));

    await writeAuditLog({
      entityType: "data_source",
      entityId: String(websiteId),
      action: "asset_review_cleared",
      actorEmail: req.userEmail,
      summary: "Cleared reviewed & fixed check-off",
    }).catch(() => {});

    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to clear asset review");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
