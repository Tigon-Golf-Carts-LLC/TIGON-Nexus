import { Router } from "express";
import { getAuth } from "@clerk/express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.get("/me", requireAuth, async (req, res) => {
  try {
    const user = await db.query.usersTable.findFirst({
      where: eq(usersTable.id, req.userId!),
    });

    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json({
      id: user.id,
      clerkId: user.clerkId,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get current user");
    res.status(500).json({ error: "Internal server error" });
  }
});

// JIT user provisioning — called on first sign-in via Clerk webhook or auto-provision
router.post("/me/provision", async (req, res) => {
  try {
    const auth = getAuth(req);
    const clerkUserId = auth?.userId;
    if (!clerkUserId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const { email, name, avatarUrl } = req.body as {
      email: string;
      name?: string;
      avatarUrl?: string;
    };

    if (!email) {
      res.status(400).json({ error: "Email is required" });
      return;
    }

    if (!email.endsWith("@tigongolfcarts.com")) {
      res.status(403).json({ error: "Access restricted to Tigon Golf Carts team members." });
      return;
    }

    const existing = await db.query.usersTable.findFirst({
      where: eq(usersTable.clerkId, clerkUserId),
    });

    if (existing) {
      res.json({
        id: existing.id,
        clerkId: existing.clerkId,
        email: existing.email,
        name: existing.name,
        avatarUrl: existing.avatarUrl,
        role: existing.role,
        createdAt: existing.createdAt.toISOString(),
      });
      return;
    }

    const allUsers = await db.select().from(usersTable).limit(1);
    const isFirstUser = allUsers.length === 0;

    const [user] = await db
      .insert(usersTable)
      .values({
        clerkId: clerkUserId,
        email,
        name: name ?? null,
        avatarUrl: avatarUrl ?? null,
        role: isFirstUser ? "admin" : "viewer",
      })
      .returning();

    res.status(201).json({
      id: user.id,
      clerkId: user.clerkId,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to provision user");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
