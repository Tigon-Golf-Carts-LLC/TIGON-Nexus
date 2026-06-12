import { Router } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

router.get("/users", requireAuth, requireAdmin, async (req, res) => {
  try {
    const users = await db.select().from(usersTable).orderBy(usersTable.createdAt);
    res.json(
      users.map((u) => ({
        id: u.id,
        clerkId: u.clerkId,
        email: u.email,
        name: u.name,
        avatarUrl: u.avatarUrl,
        role: u.role,
        createdAt: u.createdAt.toISOString(),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list users");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/users/:userId/role", requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const { role } = req.body as { role: string };

    const validRoles = ["admin", "analyst", "publisher", "viewer"] as const;
    if (!validRoles.includes(role as (typeof validRoles)[number])) {
      res.status(400).json({ error: "Invalid role" });
      return;
    }

    const previous = await db.query.usersTable.findFirst({
      where: eq(usersTable.id, userId),
    });

    const [updated] = await db
      .update(usersTable)
      .set({ role: role as (typeof validRoles)[number] })
      .where(eq(usersTable.id, userId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "user.role_changed",
      entityType: "user",
      entityId: updated.id,
      summary: `Changed role for ${updated.email} to ${updated.role}`,
      metadata: { from: previous?.role ?? null, to: updated.role },
    });

    res.json({
      id: updated.id,
      clerkId: updated.clerkId,
      email: updated.email,
      name: updated.name,
      avatarUrl: updated.avatarUrl,
      role: updated.role,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to update user role");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
