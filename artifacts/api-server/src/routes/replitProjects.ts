import { Router } from "express";
import { db, replitProjectConnectionsTable, replitFixJobsTable, websitesTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { encrypt, decrypt } from "../lib/crypto";
import { verifyReplitConnection, runFixAndDeployJob } from "../lib/replitFixService";
import { z } from "zod/v4";

const router = Router();

router.get("/replit-projects", requireAuth, async (req, res) => {
  const rows = await db
    .select({
      id: replitProjectConnectionsTable.id,
      name: replitProjectConnectionsTable.name,
      replId: replitProjectConnectionsTable.replId,
      replSlug: replitProjectConnectionsTable.replSlug,
      websiteId: replitProjectConnectionsTable.websiteId,
      websiteDomain: websitesTable.domain,
      status: replitProjectConnectionsTable.status,
      lastFixAt: replitProjectConnectionsTable.lastFixAt,
      lastDeployAt: replitProjectConnectionsTable.lastDeployAt,
      createdAt: replitProjectConnectionsTable.createdAt,
    })
    .from(replitProjectConnectionsTable)
    .leftJoin(websitesTable, eq(replitProjectConnectionsTable.websiteId, websitesTable.id))
    .orderBy(desc(replitProjectConnectionsTable.createdAt));

  res.json(rows);
});

const createBody = z.object({
  name: z.string().min(1),
  replId: z.string().min(1),
  apiToken: z.string().min(1),
  websiteId: z.number().int().optional().nullable(),
});

router.post("/replit-projects", requireAuth, async (req, res) => {
  const parsed = createBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", issues: parsed.error.issues });
    return;
  }
  const { name, replId, apiToken, websiteId } = parsed.data;

  const verify = await verifyReplitConnection(replId, apiToken);
  if (!verify.ok) {
    res.status(422).json({ error: `Could not connect to Replit: ${verify.error}` });
    return;
  }

  const apiTokenEncrypted = encrypt(apiToken);
  const [row] = await db
    .insert(replitProjectConnectionsTable)
    .values({
      name,
      replId,
      replSlug: verify.replTitle ?? name,
      apiTokenEncrypted,
      websiteId: websiteId ?? null,
      status: "connected",
    })
    .returning();

  res.status(201).json(row);
});

router.delete("/replit-projects/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(replitProjectConnectionsTable).where(eq(replitProjectConnectionsTable.id, id));
  res.json({ ok: true });
});

router.post("/replit-projects/:id/verify", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const project = await db.query.replitProjectConnectionsTable.findFirst({
    where: eq(replitProjectConnectionsTable.id, id),
  });
  if (!project) {
    res.status(404).json({ error: "Project not found" });
    return;
  }
  const token = decrypt(project.apiTokenEncrypted);
  const result = await verifyReplitConnection(project.replId, token);
  if (result.ok) {
    await db
      .update(replitProjectConnectionsTable)
      .set({ status: "connected", updatedAt: new Date() })
      .where(eq(replitProjectConnectionsTable.id, id));
  } else {
    await db
      .update(replitProjectConnectionsTable)
      .set({ status: "error", updatedAt: new Date() })
      .where(eq(replitProjectConnectionsTable.id, id));
  }
  res.json(result);
});

router.post("/replit-projects/:id/fix-and-deploy", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const project = await db.query.replitProjectConnectionsTable.findFirst({
    where: eq(replitProjectConnectionsTable.id, id),
  });
  if (!project) {
    res.status(404).json({ error: "Project not found" });
    return;
  }

  const [job] = await db
    .insert(replitFixJobsTable)
    .values({ projectId: id, status: "pending" })
    .returning();

  res.status(202).json({ jobId: job.id, message: "Fix and deploy job started" });

  setImmediate(() => {
    runFixAndDeployJob(job.id).catch((err: unknown) => {
      req.log.error({ err, jobId: job.id }, "replitFix: unhandled error in background job");
    });
  });
});

router.get("/replit-projects/:id/jobs", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const jobs = await db
    .select()
    .from(replitFixJobsTable)
    .where(eq(replitFixJobsTable.projectId, id))
    .orderBy(desc(replitFixJobsTable.createdAt))
    .limit(20);
  res.json(jobs);
});

export default router;
