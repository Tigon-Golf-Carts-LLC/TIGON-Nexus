import { Router } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import { db, usersTable, auditLogsTable } from "@workspace/db";
import { z } from "zod";
import { requireAuth } from "../middlewares/requireAuth";
import { eq, sql } from "drizzle-orm";

const router = Router();

const provisionProfileSchema = z.object({
  name: z.string().optional(),
  avatarUrl: z.string().optional(),
});

function isUniqueViolation(error: unknown): boolean {
  // Drizzle wraps the PostgreSQL error in `cause`; never classify by message.
  const seen = new Set<object>();
  while (typeof error === "object" && error !== null && !seen.has(error)) {
    seen.add(error);
    const candidate = error as { code?: unknown; cause?: unknown };
    if (candidate.code === "23505") return true;
    error = candidate.cause;
  }
  return false;
}

// Emails (server-controlled) that are always admins, regardless of signup
// order. Comma-separated in ADMIN_EMAILS. Case-insensitive.
function getAdminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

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

    const profile = provisionProfileSchema.safeParse(req.body);
    if (!profile.success) {
      res.status(400).json({
        error: "Expected a profile object with optional string fields: name and avatarUrl.",
      });
      return;
    }

    // Derive identity from Clerk server-side. NEVER trust client-supplied
    // email for domain/role decisions — that would let a logged-in user forge
    // an allowlisted email in the request body and self-provision as admin.
    const clerkUser = await clerkClient.users.getUser(clerkUserId);
    const primaryEmail = clerkUser.emailAddresses.find(
      (e) => e.id === clerkUser.primaryEmailAddressId,
    );
    const email = primaryEmail?.emailAddress.toLowerCase();

    if (!email) {
      res.status(400).json({ error: "Email is required" });
      return;
    }

    // Only a Clerk-VERIFIED address may drive domain, role, or account-linking
    // decisions. An unverified but corporate-looking primary email must not be
    // able to claim (re-link) an existing account row or gain domain access.
    if (primaryEmail?.verification?.status !== "verified") {
      res.status(403).json({ error: "Please verify your email address before signing in." });
      return;
    }

    if (!email.endsWith("@tigongolfcarts.com")) {
      res.status(403).json({ error: "Access restricted to Tigon Golf Carts team members." });
      return;
    }

    const { name, avatarUrl } = profile.data;
    const resolvedName =
      name ?? ([clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") || null);
    const resolvedAvatar = avatarUrl ?? clerkUser.imageUrl ?? null;

    const adminEmails = getAdminEmails();

    const existing = await db.query.usersTable.findFirst({
      where: eq(usersTable.clerkId, clerkUserId),
    });

    if (existing) {
      // Base the admin decision on the CURRENT Clerk-derived email, never the
      // stored DB email (which could be stale or tainted by a prior, less
      // strict implementation). Upgrade-only (never downgrade), and sync the
      // persisted email to the Clerk-verified value.
      const needsRoleUpgrade = adminEmails.has(email) && existing.role !== "admin";
      const needsEmailSync = existing.email !== email;
      let user = existing;
      if (needsRoleUpgrade || needsEmailSync) {
        const [updated] = await db
          .update(usersTable)
          .set({
            email,
            ...(needsRoleUpgrade ? { role: "admin" as const } : {}),
          })
          .where(eq(usersTable.id, existing.id))
          .returning();
        user = updated;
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
      return;
    }

    // No row for this Clerk user id — but a row may exist for the same
    // Clerk-VERIFIED email with a stale clerk_id (e.g. the database was
    // restored/copied from an environment using a different Clerk instance,
    // whose user ids differ). Email is derived server-side from Clerk and
    // domain-restricted above, so re-linking the row by email is safe; without
    // this, the insert below would violate users_email_unique and the user
    // would be locked out of their own account.
    const byEmail = await db.query.usersTable.findFirst({
      where: eq(usersTable.email, email),
    });
    if (byEmail) {
      const relinked = await db.transaction(async (tx) => {
        // Read under a row lock so concurrent relinks record the actual prior
        // identity, not the potentially stale email lookup above.
        const [current] = await tx.select().from(usersTable)
          .where(eq(usersTable.id, byEmail.id)).for("update");
        if (!current || current.email !== email) {
          throw new Error("Account changed during relink; retry provisioning");
        }
        if (current.clerkId === clerkUserId) return current;

        const [updated] = await tx
          .update(usersTable)
          .set({
            clerkId: clerkUserId,
            ...(adminEmails.has(email) && current.role !== "admin"
              ? { role: "admin" as const }
              : {}),
          })
          .where(eq(usersTable.id, current.id))
          .returning();

        // Unlike ordinary best-effort audit callers, identity ownership must
        // not commit unless its audit entry commits in the same transaction.
        await tx.insert(auditLogsTable).values({
          actorUserId: updated.id,
          actorEmail: updated.email,
          action: "user.clerk_id_relinked",
          entityType: "user",
          entityId: String(updated.id),
          summary: `Re-linked account for ${updated.email} to a new sign-in identity (previous id was stale).`,
          metadata: { previousClerkId: current.clerkId, newClerkId: clerkUserId },
        });
        return updated;
      });

      res.json({
        id: relinked.id,
        clerkId: relinked.clerkId,
        email: relinked.email,
        name: relinked.name,
        avatarUrl: relinked.avatarUrl,
        role: relinked.role,
        createdAt: relinked.createdAt.toISOString(),
      });
      return;
    }

    let user: typeof usersTable.$inferSelect;
    let created = true;
    try {
      user = await db.transaction(async (tx) => {
      // Serialize the empty-table check and insert across server instances.
      // Unlike a process mutex/advisory lock, this also excludes other user
      // writers. Ordinary reads remain available; the lock releases on rollback
      // as well as commit. READ COMMITTED gives a fresh snapshot after waiting.
      await tx.execute(sql`LOCK TABLE ${usersTable} IN SHARE ROW EXCLUSIVE MODE`);
      const allUsers = await tx.select().from(usersTable).limit(1);
      const role = adminEmails.has(email) || allUsers.length === 0 ? "admin" : "viewer";
      const [created] = await tx
        .insert(usersTable)
        .values({
          clerkId: clerkUserId,
          email,
          name: resolvedName,
          avatarUrl: resolvedAvatar,
          role,
        })
        .returning();
      return created;
      }, { isolationLevel: "read committed" });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // A concurrent insert may have won after our lookups. Only return a
      // persisted row owned by this verified identity, never an email-only
      // match or the proposed role/profile from the losing insert.
      const persisted = await db.query.usersTable.findFirst({
        where: eq(usersTable.clerkId, clerkUserId),
      });
      if (!persisted) throw err;
      user = persisted;
      created = false;
    }

    res.status(created ? 201 : 200).json({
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
