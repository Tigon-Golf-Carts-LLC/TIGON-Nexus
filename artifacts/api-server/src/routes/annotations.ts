import { Router } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import {
  CreateAnnotationBody,
  UpdateAnnotationBody,
} from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import {
  getAnnotations,
  listAlgorithmUpdates,
  createAnnotation,
  updateAnnotation,
  deleteAnnotation,
  getAnnotationRow,
  websiteExists,
  type AnnotationPeriod,
} from "../lib/annotationService";

const router = Router();

function parsePeriod(raw: unknown): AnnotationPeriod {
  return raw === "7d" || raw === "30d" || raw === "90d" || raw === "all"
    ? raw
    : "all";
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ── List timeline annotations ────────────────────────────────────────────────
router.get("/annotations", requireAuth, async (req, res) => {
  try {
    const period = parsePeriod(req.query.period);
    const websiteId =
      req.query.websiteId != null && req.query.websiteId !== ""
        ? Number(req.query.websiteId)
        : null;
    if (websiteId != null && Number.isNaN(websiteId)) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    const items = await getAnnotations({ websiteId, period });
    res.json(items);
  } catch (err) {
    req.log.error({ err }, "Failed to list annotations");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Create a manual annotation ───────────────────────────────────────────────
router.post("/annotations", requireAuth, async (req, res) => {
  try {
    const parsed = CreateAnnotationBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid input", details: parsed.error.issues });
      return;
    }
    const { scope, websiteId, date, title, description, category } = parsed.data;
    if (scope === "site" && websiteId == null) {
      res.status(400).json({ error: "websiteId is required for site-scoped annotations" });
      return;
    }
    if (websiteId != null && !(await websiteExists(websiteId))) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const item = await createAnnotation({
      scope,
      websiteId: websiteId ?? null,
      date: toIsoDate(date),
      title,
      description: description ?? null,
      category: category ?? "manual",
      createdByEmail: req.userEmail ?? null,
    });
    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "annotation.created",
      entityType: "annotation",
      entityId: item.id,
      summary: `Created annotation "${item.title}"`,
      metadata: { scope: item.scope, websiteId: item.websiteId },
    });
    res.status(201).json(item);
  } catch (err) {
    req.log.error({ err }, "Failed to create annotation");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Update a manual annotation (creator or admin) ────────────────────────────
router.patch("/annotations/:annotationId", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.annotationId);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: "Invalid annotationId" });
      return;
    }
    const existing = await getAnnotationRow(id);
    if (!existing) {
      res.status(404).json({ error: "Annotation not found" });
      return;
    }
    if (existing.source === "auto") {
      res.status(403).json({ error: "Auto-generated annotations cannot be edited" });
      return;
    }
    const isOwner =
      existing.createdByEmail != null &&
      existing.createdByEmail === req.userEmail;
    if (!isOwner && req.userRole !== "admin") {
      res.status(403).json({ error: "Only the creator or an admin can edit this annotation" });
      return;
    }
    const parsed = UpdateAnnotationBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid input", details: parsed.error.issues });
      return;
    }
    const { scope, websiteId, date, title, description, category } = parsed.data;
    if (scope === "site" && websiteId == null) {
      res.status(400).json({ error: "websiteId is required for site-scoped annotations" });
      return;
    }
    if (websiteId != null && !(await websiteExists(websiteId))) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const updated = await updateAnnotation(id, {
      ...(scope !== undefined ? { scope } : {}),
      ...(websiteId !== undefined ? { websiteId } : {}),
      ...(date !== undefined ? { date: toIsoDate(date) } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(category !== undefined ? { category } : {}),
    });
    if (!updated) {
      res.status(404).json({ error: "Annotation not found" });
      return;
    }
    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "annotation.updated",
      entityType: "annotation",
      entityId: id,
      summary: `Updated annotation "${updated.title}"`,
    });
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to update annotation");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Delete a manual annotation (creator or admin) ────────────────────────────
router.delete("/annotations/:annotationId", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.annotationId);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: "Invalid annotationId" });
      return;
    }
    const existing = await getAnnotationRow(id);
    if (!existing) {
      res.status(404).json({ error: "Annotation not found" });
      return;
    }
    if (existing.source === "auto") {
      res.status(403).json({ error: "Auto-generated annotations cannot be deleted" });
      return;
    }
    const isOwner =
      existing.createdByEmail != null &&
      existing.createdByEmail === req.userEmail;
    if (!isOwner && req.userRole !== "admin") {
      res.status(403).json({ error: "Only the creator or an admin can delete this annotation" });
      return;
    }
    await deleteAnnotation(id);
    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "annotation.deleted",
      entityType: "annotation",
      entityId: id,
      summary: `Deleted annotation "${existing.title}"`,
    });
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete annotation");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── List known Google algorithm updates ──────────────────────────────────────
router.get("/algorithm-updates", requireAuth, async (_req, res) => {
  try {
    const items = await listAlgorithmUpdates();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
