import { Router } from "express";
import { db, mcpTokensTable } from "@workspace/db";
import { and, eq, gt } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

/**
 * List the current user's connected MCP apps. A "connected app" is any of the
 * user's non-revoked token grants whose refresh token has not yet expired.
 * Scoping to refresh-token (not access-token) lifetime keeps still-refreshable
 * connections visible and revocable even after the 1h access token lapses.
 */
router.get("/connected-apps", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(mcpTokensTable)
      .where(
        and(
          eq(mcpTokensTable.userId, req.userId!),
          eq(mcpTokensTable.revoked, false),
          gt(mcpTokensTable.refreshExpiresAt, new Date()),
        ),
      );
    res.json(
      rows.map((t) => ({
        id: t.id,
        clientName: t.clientName,
        scope: t.scope,
        createdAt: t.createdAt,
        lastUsedAt: t.lastUsedAt,
        accessExpiresAt: t.accessExpiresAt,
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list connected apps");
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * Revoke a connected MCP app. Only the owning user may revoke their own token.
 */
router.delete("/connected-apps/:id", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }

    const token = await db.query.mcpTokensTable.findFirst({
      where: eq(mcpTokensTable.id, id),
    });

    if (!token || token.userId !== req.userId) {
      res.status(404).json({ error: "Connected app not found" });
      return;
    }

    if (!token.revoked) {
      await db.update(mcpTokensTable).set({ revoked: true }).where(eq(mcpTokensTable.id, id));
      await writeAuditLog({
        actorUserId: req.userId,
        actorEmail: req.userEmail,
        action: "mcp.revoked",
        entityType: "mcp_client",
        entityId: token.clientId,
        summary: `Revoked MCP app "${token.clientName}"`,
        metadata: { clientName: token.clientName },
      });
    }

    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to revoke connected app");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
