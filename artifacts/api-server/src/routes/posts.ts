import { Router } from "express";
import {
  db,
  socialPostsTable,
  socialPostTargetsTable,
  usersTable,
  websitesTable,
  type SocialPost,
  type SocialPostTarget,
} from "@workspace/db";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { CreatePostBody, UpdatePostBody, UpdatePostStatusBody } from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import {
  getUtmSettings,
  buildTaggedUrl,
  defaultLandingUrl,
  type UtmSettings,
} from "../lib/utm";
import { regenerateAttributionForPost } from "../lib/attributionService";

const router = Router();

/**
 * Compute the UTM-tagged destination link for each target of a post, honoring
 * the per-post toggle and campaign override plus global naming conventions.
 * When UTM is disabled, the bare landing URL is stored (no params).
 */
async function applyTaggedUrls(
  post: SocialPost,
  targets: SocialPostTarget[],
  settings?: UtmSettings,
): Promise<void> {
  const utmSettings = settings ?? (await getUtmSettings());
  const website =
    post.websiteId != null
      ? await db.query.websitesTable.findFirst({
          where: eq(websitesTable.id, post.websiteId),
        })
      : null;
  const landing = post.landingUrl?.trim() || defaultLandingUrl(website?.domain ?? null);

  for (const t of targets) {
    const taggedUrl = post.utmEnabled
      ? buildTaggedUrl(landing, {
          platform: t.platform,
          postId: post.id,
          campaign: post.utmCampaign ?? null,
          settings: utmSettings,
        })
      : landing;
    await db
      .update(socialPostTargetsTable)
      .set({ taggedUrl })
      .where(eq(socialPostTargetsTable.id, t.id));
  }
}

const PRIORITY_PLATFORMS = ["meta", "x", "linkedin", "youtube"];

function canPublish(role: string | undefined): boolean {
  return role === "admin" || role === "publisher";
}

function formatTarget(t: SocialPostTarget) {
  return {
    id: t.id,
    postId: t.postId,
    platform: t.platform,
    content: t.content ?? null,
    status: t.status,
    publishedAt: t.publishedAt ? t.publishedAt.toISOString() : null,
    externalUrl: t.externalUrl ?? null,
    taggedUrl: t.taggedUrl ?? null,
    likes: t.likes,
    reach: t.reach,
    clicks: t.clicks,
    errorMessage: t.errorMessage ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

function formatPost(
  p: SocialPost,
  targets: SocialPostTarget[],
  websiteDomain: string | null,
  websiteDisplayName: string | null,
  authorName: string | null,
) {
  return {
    id: p.id,
    title: p.title,
    body: p.body,
    status: p.status,
    websiteId: p.websiteId ?? null,
    websiteDomain,
    websiteDisplayName,
    authorUserId: p.authorUserId,
    authorName,
    mediaUrls: p.mediaUrls ?? [],
    utmEnabled: p.utmEnabled,
    utmCampaign: p.utmCampaign ?? null,
    landingUrl: p.landingUrl ?? null,
    scheduledFor: p.scheduledFor ? p.scheduledFor.toISOString() : null,
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    targets: targets.map(formatTarget),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

async function loadPostResponse(post: SocialPost) {
  const targets = await db
    .select()
    .from(socialPostTargetsTable)
    .where(eq(socialPostTargetsTable.postId, post.id))
    .orderBy(socialPostTargetsTable.id);

  const website =
    post.websiteId != null
      ? await db.query.websitesTable.findFirst({
          where: eq(websitesTable.id, post.websiteId),
        })
      : null;

  const author = await db.query.usersTable.findFirst({
    where: eq(usersTable.id, post.authorUserId),
  });

  return formatPost(
    post,
    targets,
    website?.domain ?? null,
    website?.displayName ?? website?.domain ?? null,
    author?.name ?? author?.email ?? null,
  );
}

router.get("/posts", requireAuth, async (req, res) => {
  try {
    const conds = [];
    const status = req.query.status ? String(req.query.status) : null;
    if (status) conds.push(eq(socialPostsTable.status, status as SocialPost["status"]));
    const websiteId = req.query.websiteId != null ? Number(req.query.websiteId) : null;
    if (websiteId != null && !Number.isNaN(websiteId)) {
      conds.push(eq(socialPostsTable.websiteId, websiteId));
    }
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    if (from && !Number.isNaN(from.getTime())) {
      conds.push(gte(socialPostsTable.scheduledFor, from));
    }
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to && !Number.isNaN(to.getTime())) {
      conds.push(lte(socialPostsTable.scheduledFor, to));
    }

    const posts = await db
      .select()
      .from(socialPostsTable)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(socialPostsTable.createdAt));

    const platform = req.query.platform ? String(req.query.platform) : null;

    const responses = await Promise.all(posts.map(loadPostResponse));
    const filtered = platform
      ? responses.filter((r) => r.targets.some((t) => t.platform === platform))
      : responses;

    res.json(filtered);
  } catch (err) {
    req.log.error({ err }, "Failed to list posts");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/posts/:postId", requireAuth, async (req, res) => {
  try {
    const postId = Number(req.params.postId);
    const post = await db.query.socialPostsTable.findFirst({
      where: eq(socialPostsTable.id, postId),
    });
    if (!post) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    res.json(await loadPostResponse(post));
  } catch (err) {
    req.log.error({ err }, "Failed to get post");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/posts", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const body = CreatePostBody.parse(req.body);

    const dedupedPlatforms = Array.from(new Set(body.targets.map((t) => t.platform)));
    if (dedupedPlatforms.length !== body.targets.length) {
      res.status(400).json({ error: "Duplicate platform in targets" });
      return;
    }

    // Enforce the approval workflow: new posts may only start as draft or
    // approved. Scheduling/publishing happens via dedicated transition routes.
    const requestedStatus = body.status ?? "draft";
    if (requestedStatus !== "draft" && requestedStatus !== "approved") {
      res.status(400).json({ error: "New posts must start as draft or approved" });
      return;
    }

    const [post] = await db
      .insert(socialPostsTable)
      .values({
        title: body.title,
        body: body.body,
        status: requestedStatus,
        websiteId: body.websiteId ?? null,
        authorUserId: req.userId!,
        mediaUrls: body.mediaUrls ?? [],
        utmEnabled: body.utmEnabled ?? true,
        utmCampaign: body.utmCampaign ?? null,
        landingUrl: body.landingUrl ?? null,
        scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
      })
      .returning();

    await db.insert(socialPostTargetsTable).values(
      body.targets.map((t) => ({
        postId: post.id,
        platform: t.platform,
        content: t.content ?? null,
      })),
    );

    res.status(201).json(await loadPostResponse(post));
  } catch (err) {
    req.log.error({ err }, "Failed to create post");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/posts/:postId", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const postId = Number(req.params.postId);
    const body = UpdatePostBody.parse(req.body);

    const existing = await db.query.socialPostsTable.findFirst({
      where: eq(socialPostsTable.id, postId),
    });
    if (!existing) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    if (existing.status === "published") {
      res.status(409).json({ error: "Published posts cannot be edited" });
      return;
    }

    // Validate the entire payload BEFORE any write so a 400 never leaves
    // partially-persisted changes.
    if (body.targets !== undefined) {
      const dedupedPlatforms = Array.from(new Set(body.targets.map((t) => t.platform)));
      if (dedupedPlatforms.length !== body.targets.length) {
        res.status(400).json({ error: "Duplicate platform in targets" });
        return;
      }
    }

    const update: Partial<typeof socialPostsTable.$inferInsert> = { updatedAt: new Date() };
    if (body.title !== undefined) update.title = body.title;
    if (body.body !== undefined) update.body = body.body;
    if (body.websiteId !== undefined) update.websiteId = body.websiteId ?? null;
    if (body.mediaUrls !== undefined) update.mediaUrls = body.mediaUrls;
    if (body.utmEnabled !== undefined) update.utmEnabled = body.utmEnabled;
    if (body.utmCampaign !== undefined) update.utmCampaign = body.utmCampaign ?? null;
    if (body.landingUrl !== undefined) update.landingUrl = body.landingUrl ?? null;
    if (body.scheduledFor !== undefined) {
      update.scheduledFor = body.scheduledFor ? new Date(body.scheduledFor) : null;
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(socialPostsTable)
        .set(update)
        .where(eq(socialPostsTable.id, postId))
        .returning();

      // Replace targets when provided.
      if (body.targets !== undefined) {
        await tx.delete(socialPostTargetsTable).where(eq(socialPostTargetsTable.postId, postId));
        if (body.targets.length > 0) {
          await tx.insert(socialPostTargetsTable).values(
            body.targets.map((t) => ({
              postId,
              platform: t.platform,
              content: t.content ?? null,
            })),
          );
        }
      }
      return row;
    });

    // Tagged URLs are computed at schedule time; recompute if the post is
    // already scheduled and its targets/landing/campaign/toggle may have moved.
    if (updated.status === "scheduled") {
      const targets = await db
        .select()
        .from(socialPostTargetsTable)
        .where(eq(socialPostTargetsTable.postId, postId));
      await applyTaggedUrls(updated, targets);
    }

    res.json(await loadPostResponse(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to update post");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/posts/:postId", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const postId = Number(req.params.postId);
    const existing = await db.query.socialPostsTable.findFirst({
      where: eq(socialPostsTable.id, postId),
    });
    if (!existing) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    await db.delete(socialPostsTable).where(eq(socialPostsTable.id, postId));
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete post");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/posts/:postId/status", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const postId = Number(req.params.postId);
    const body = UpdatePostStatusBody.parse(req.body);

    const existing = await db.query.socialPostsTable.findFirst({
      where: eq(socialPostsTable.id, postId),
    });
    if (!existing) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    if (existing.status === "published") {
      res.status(409).json({ error: "Published posts cannot change status" });
      return;
    }
    if (body.status === "scheduled" && !body.scheduledFor && !existing.scheduledFor) {
      res.status(400).json({ error: "scheduledFor is required to schedule a post" });
      return;
    }

    const update: Partial<typeof socialPostsTable.$inferInsert> = {
      status: body.status,
      updatedAt: new Date(),
    };
    if (body.scheduledFor !== undefined) {
      update.scheduledFor = body.scheduledFor ? new Date(body.scheduledFor) : null;
    }

    const [updated] = await db
      .update(socialPostsTable)
      .set(update)
      .where(eq(socialPostsTable.id, postId))
      .returning();

    // Compute UTM-tagged destination links when a post is scheduled.
    if (body.status === "scheduled") {
      const targets = await db
        .select()
        .from(socialPostTargetsTable)
        .where(eq(socialPostTargetsTable.postId, postId));
      await applyTaggedUrls(updated, targets);
    }

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: `post.${body.status}`,
      entityType: "social_post",
      entityId: postId,
      summary: `Post "${updated.title}" moved to ${body.status}`,
      metadata: { from: existing.status, to: body.status },
    });

    res.json(await loadPostResponse(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to update post status");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/posts/:postId/publish", requireAuth, async (req, res) => {
  try {
    if (!canPublish(req.userRole)) {
      res.status(403).json({ error: "Publisher or admin role required" });
      return;
    }
    const postId = Number(req.params.postId);
    const existing = await db.query.socialPostsTable.findFirst({
      where: eq(socialPostsTable.id, postId),
    });
    if (!existing) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    if (existing.status === "published") {
      res.status(409).json({ error: "Post is already published" });
      return;
    }

    const now = new Date();
    const targets = await db
      .select()
      .from(socialPostTargetsTable)
      .where(eq(socialPostTargetsTable.postId, postId));

    // Ensure tagged URLs exist even if the post was published without first
    // moving through the scheduled state.
    await applyTaggedUrls(existing, targets);

    // Simulated publish: mark each target published and seed engagement analytics.
    for (const t of targets) {
      const reach = 500 + Math.floor(Math.random() * 9500);
      const likes = Math.floor(reach * (0.02 + Math.random() * 0.06));
      const clicks = Math.floor(reach * (0.005 + Math.random() * 0.03));
      await db
        .update(socialPostTargetsTable)
        .set({
          status: "published",
          publishedAt: now,
          externalUrl: `https://${t.platform}.example.com/p/${postId}-${t.id}`,
          likes,
          reach,
          clicks,
        })
        .where(eq(socialPostTargetsTable.id, t.id));
    }

    const [updated] = await db
      .update(socialPostsTable)
      .set({ status: "published", publishedAt: now, updatedAt: now })
      .where(eq(socialPostsTable.id, postId))
      .returning();

    // Generate seeded UTM attribution for the freshly published post.
    await regenerateAttributionForPost(postId);

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "post.published",
      entityType: "social_post",
      entityId: postId,
      summary: `Published "${updated.title}" to ${targets.length} platform(s)`,
      metadata: { platforms: targets.map((t) => t.platform) },
    });

    res.json(await loadPostResponse(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to publish post");
    res.status(500).json({ error: "Internal server error" });
  }
});

export { PRIORITY_PLATFORMS };
export default router;
