import type { Request } from "express";
import { db, mcpTokensTable, usersTable, type McpToken, type User } from "@workspace/db";
import { eq } from "drizzle-orm";
import { hashToken } from "../oauthStore";

export interface McpAuthContext {
  token: McpToken;
  user: User;
}

/**
 * Resolve and validate the Bearer access token on an incoming MCP request.
 *
 * Note: Bearer auth is correct here. The "no Authorization header" rule in this
 * codebase applies to the browser → `/api` calls (which use Clerk cookies). The
 * MCP transport at `/mcp` is a machine-to-machine surface authenticated with the
 * opaque OAuth access tokens minted by the authorization server.
 *
 * Returns null when the token is missing, malformed, unknown, revoked, expired,
 * or its owning user no longer exists.
 */
export async function resolveMcpBearer(req: Request): Promise<McpAuthContext | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;

  const raw = header.slice("Bearer ".length).trim();
  if (!raw) return null;

  const token = await db.query.mcpTokensTable.findFirst({
    where: eq(mcpTokensTable.accessTokenHash, hashToken(raw)),
  });

  if (!token || token.revoked || token.accessExpiresAt < new Date()) return null;

  const user = await db.query.usersTable.findFirst({
    where: eq(usersTable.id, token.userId),
  });
  if (!user) return null;

  // Re-enforce the domain restriction at request time, not only at authorize
  // time: a valid token must never grant MCP access to an out-of-domain user.
  // Lower-cased so an uppercase domain does not slip past the check.
  if (!user.email?.toLowerCase().endsWith("@tigongolfcarts.com")) return null;

  // Best-effort lastUsedAt touch (throttled to once per minute to avoid a write
  // on every single tool call within a session).
  const lastUsed = token.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - lastUsed > 60_000) {
    db.update(mcpTokensTable)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpTokensTable.id, token.id))
      .catch(() => {});
  }

  return { token, user };
}
