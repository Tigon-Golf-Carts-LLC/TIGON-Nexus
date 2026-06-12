import { Router } from "express";
import { db, mediaAssetsTable, type MediaAsset } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { CreateMediaBody } from "@workspace/api-zod";

const router = Router();

function canPublish(role: string | undefined): boolean {
  return role === "admin" || role === "publisher";
}

function formatMedia(m: MediaAsset) {
  return {
    id: m.id,
    url: m.url,
    type: m.type,
    fileName: m.fileName,
    width: m.width ?? null,
    height: m.height ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

router.get("/media", requireAuth, async (req, res) => {
  try {
    const assets = await db
      .select()
      .from(mediaAssetsTable)
      .orderBy(desc(mediaAssetsTable.createdAt));
    res.json(assets.map(formatMedia));
  } catch (err) {
    req.log.error({ err }, "Failed to list media");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/media", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const body = CreateMediaBody.parse(req.body);
    const [asset] = await db
      .insert(mediaAssetsTable)
      .values({
        url: body.url,
        type: body.type ?? "image",
        fileName: body.fileName,
        width: body.width ?? null,
        height: body.height ?? null,
        uploadedByUserId: req.userId ?? null,
      })
      .returning();
    res.status(201).json(formatMedia(asset));
  } catch (err) {
    req.log.error({ err }, "Failed to create media");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/media/:mediaId", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const mediaId = Number(req.params.mediaId);
    const existing = await db.query.mediaAssetsTable.findFirst({
      where: eq(mediaAssetsTable.id, mediaId),
    });
    if (!existing) {
      res.status(404).json({ error: "Media not found" });
      return;
    }
    await db.delete(mediaAssetsTable).where(eq(mediaAssetsTable.id, mediaId));
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete media");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
