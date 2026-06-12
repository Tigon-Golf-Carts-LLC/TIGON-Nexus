import { Router } from "express";
import { db, mcpClientsTable, mcpAuthCodesTable, mcpTokensTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { writeAuditLog } from "../lib/auditLog";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  MCP_SCOPE,
  generateOpaqueToken,
  generateClientId,
  hashToken,
  verifyPkce,
  getBaseUrl,
  isValidRedirectUri,
} from "../lib/oauthStore";

/**
 * Public OAuth 2.1 authorization-server endpoints. These implement the protocol
 * surface a remote MCP client (Claude) needs: discovery metadata, Dynamic Client
 * Registration, the token endpoint, and token revocation. They are mounted
 * OUTSIDE the `/api` prefix (well-known URIs must live at the host root).
 *
 * The actual user consent/authorization happens in the browser: the frontend
 * `/oauth/authorize` consent page (Clerk-protected) calls the authenticated
 * `POST /api/oauth/authorize` endpoint below to mint a single-use auth code.
 */
export const oauthPublicRouter: Router = Router();

// ─── Discovery metadata ──────────────────────────────────────────────────────

function authServerMetadata(req: Parameters<typeof getBaseUrl>[0]) {
  const base = getBaseUrl(req);
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [MCP_SCOPE],
  };
}

function protectedResourceMetadata(req: Parameters<typeof getBaseUrl>[0]) {
  const base = getBaseUrl(req);
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
  };
}

// RFC 8414 path-insertion variants (`/.well-known/...-server/mcp`) are probed by
// some MCP clients alongside the bare well-known URIs.
oauthPublicRouter.get("/.well-known/oauth-authorization-server", (req, res) => {
  res.json(authServerMetadata(req));
});
oauthPublicRouter.get("/.well-known/oauth-authorization-server/mcp", (req, res) => {
  res.json(authServerMetadata(req));
});

oauthPublicRouter.get("/.well-known/oauth-protected-resource", (req, res) => {
  res.json(protectedResourceMetadata(req));
});
oauthPublicRouter.get("/.well-known/oauth-protected-resource/mcp", (req, res) => {
  res.json(protectedResourceMetadata(req));
});

// ─── Dynamic Client Registration (RFC 7591) ──────────────────────────────────

oauthPublicRouter.post("/oauth/register", async (req, res) => {
  try {
    const body = req.body ?? {};
    const redirectUris: unknown = body.redirect_uris;

    if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
      res.status(400).json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be a non-empty array (max 10)" });
      return;
    }
    if (!redirectUris.every(isValidRedirectUri)) {
      res.status(400).json({
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be absolute https URIs (http allowed only for localhost)",
      });
      return;
    }

    const clientId = generateClientId();
    const clientName = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim() : "MCP Client";
    const grantTypes = Array.isArray(body.grant_types) && body.grant_types.length > 0
      ? body.grant_types.filter((g: unknown) => typeof g === "string")
      : ["authorization_code", "refresh_token"];
    const responseTypes = Array.isArray(body.response_types) && body.response_types.length > 0
      ? body.response_types.filter((r: unknown) => typeof r === "string")
      : ["code"];

    await db.insert(mcpClientsTable).values({
      clientId,
      clientName,
      redirectUris: redirectUris as string[],
      grantTypes,
      responseTypes,
      tokenEndpointAuthMethod: "none",
      scope: MCP_SCOPE,
    });

    res.status(201).json({
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: grantTypes,
      response_types: responseTypes,
      token_endpoint_auth_method: "none",
      scope: MCP_SCOPE,
      client_id_issued_at: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    req.log.error({ err }, "DCR registration failed");
    res.status(500).json({ error: "server_error" });
  }
});

// ─── Token endpoint ───────────────────────────────────────────────────────────

oauthPublicRouter.post("/oauth/token", async (req, res) => {
  try {
    const grantType = req.body?.grant_type;

    if (grantType === "authorization_code") {
      const { code, redirect_uri: redirectUri, client_id: clientId, code_verifier: codeVerifier } = req.body ?? {};

      if (!code || !clientId || !codeVerifier) {
        res.status(400).json({ error: "invalid_request", error_description: "code, client_id and code_verifier are required" });
        return;
      }

      const codeRecord = await db.query.mcpAuthCodesTable.findFirst({
        where: eq(mcpAuthCodesTable.codeHash, hashToken(String(code))),
      });

      if (!codeRecord || codeRecord.used || codeRecord.expiresAt < new Date()) {
        res.status(400).json({ error: "invalid_grant", error_description: "Authorization code is invalid or expired" });
        return;
      }
      if (codeRecord.clientId !== clientId || codeRecord.redirectUri !== redirectUri) {
        res.status(400).json({ error: "invalid_grant", error_description: "client_id or redirect_uri mismatch" });
        return;
      }
      if (!verifyPkce(String(codeVerifier), codeRecord.codeChallenge, codeRecord.codeChallengeMethod)) {
        res.status(400).json({ error: "invalid_grant", error_description: "PKCE verification failed" });
        return;
      }

      // The client must still exist (not deleted/revoked) to exchange a code.
      const client = await db.query.mcpClientsTable.findFirst({
        where: eq(mcpClientsTable.clientId, codeRecord.clientId),
      });
      if (!client) {
        res.status(401).json({ error: "invalid_client", error_description: "Unknown or revoked client" });
        return;
      }

      // Single-use: burn the code immediately.
      await db.update(mcpAuthCodesTable).set({ used: true }).where(eq(mcpAuthCodesTable.id, codeRecord.id));

      const tokens = await issueTokens({
        clientId: codeRecord.clientId,
        clientName: client.clientName,
        userId: codeRecord.userId,
        scope: codeRecord.scope ?? MCP_SCOPE,
      });

      res.json(tokens);
      return;
    }

    if (grantType === "refresh_token") {
      const { refresh_token: refreshToken, client_id: clientId } = req.body ?? {};
      if (!refreshToken) {
        res.status(400).json({ error: "invalid_request", error_description: "refresh_token is required" });
        return;
      }

      const tokenRecord = await db.query.mcpTokensTable.findFirst({
        where: eq(mcpTokensTable.refreshTokenHash, hashToken(String(refreshToken))),
      });

      if (
        !tokenRecord ||
        tokenRecord.revoked ||
        !tokenRecord.refreshExpiresAt ||
        tokenRecord.refreshExpiresAt < new Date()
      ) {
        res.status(400).json({ error: "invalid_grant", error_description: "Refresh token is invalid or expired" });
        return;
      }
      if (clientId && tokenRecord.clientId !== clientId) {
        res.status(400).json({ error: "invalid_grant", error_description: "client_id mismatch" });
        return;
      }

      // The client must still exist (not deleted/revoked) to refresh.
      const client = await db.query.mcpClientsTable.findFirst({
        where: eq(mcpClientsTable.clientId, tokenRecord.clientId),
      });
      if (!client) {
        res.status(401).json({ error: "invalid_client", error_description: "Unknown or revoked client" });
        return;
      }

      // Rotate: revoke the old row and issue a fresh access + refresh pair.
      await db.update(mcpTokensTable).set({ revoked: true }).where(eq(mcpTokensTable.id, tokenRecord.id));

      const tokens = await issueTokens({
        clientId: tokenRecord.clientId,
        clientName: tokenRecord.clientName,
        userId: tokenRecord.userId,
        scope: tokenRecord.scope ?? MCP_SCOPE,
      });

      res.json(tokens);
      return;
    }

    res.status(400).json({ error: "unsupported_grant_type" });
  } catch (err) {
    req.log.error({ err }, "Token endpoint failed");
    res.status(500).json({ error: "server_error" });
  }
});

// ─── Token revocation (RFC 7009) ──────────────────────────────────────────────

oauthPublicRouter.post("/oauth/revoke", async (req, res) => {
  try {
    const token = req.body?.token;
    if (token) {
      const hash = hashToken(String(token));
      // The token may be either an access or a refresh token.
      const byAccess = await db.query.mcpTokensTable.findFirst({
        where: eq(mcpTokensTable.accessTokenHash, hash),
      });
      const target =
        byAccess ??
        (await db.query.mcpTokensTable.findFirst({
          where: eq(mcpTokensTable.refreshTokenHash, hash),
        }));
      if (target && !target.revoked) {
        await db.update(mcpTokensTable).set({ revoked: true }).where(eq(mcpTokensTable.id, target.id));
      }
    }
    // RFC 7009: always respond 200, even for unknown tokens.
    res.status(200).json({});
  } catch (err) {
    req.log.error({ err }, "Token revocation failed");
    res.status(200).json({});
  }
});

async function issueTokens(params: {
  clientId: string;
  clientName: string;
  userId: number;
  scope: string;
}) {
  const accessToken = generateOpaqueToken();
  const refreshToken = generateOpaqueToken();
  const now = Date.now();

  await db.insert(mcpTokensTable).values({
    accessTokenHash: hashToken(accessToken),
    refreshTokenHash: hashToken(refreshToken),
    clientId: params.clientId,
    clientName: params.clientName,
    userId: params.userId,
    scope: params.scope,
    accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
    refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: params.scope,
  };
}

/**
 * Authenticated authorization endpoint, mounted under `/api`. The frontend
 * consent page POSTs here once the signed-in user approves. Clerk cookie auth +
 * the @tigongolfcarts.com domain restriction are re-enforced here. On success
 * it mints a single-use PKCE auth code and returns the client redirect URL.
 */
export const oauthApiRouter: Router = Router();

oauthApiRouter.post("/oauth/authorize", requireAuth, async (req, res) => {
  try {
    if (!req.userEmail?.endsWith("@tigongolfcarts.com")) {
      res.status(403).json({ error: "Access restricted to Tigon Golf Carts team members." });
      return;
    }

    const {
      action,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: codeChallengeMethod,
      state,
      scope,
    } = req.body ?? {};

    const isDeny = action === "deny";

    if (!clientId || !redirectUri || (!isDeny && !codeChallenge)) {
      res.status(400).json({ error: "client_id, redirect_uri and code_challenge are required" });
      return;
    }
    if (!isDeny && codeChallengeMethod && codeChallengeMethod !== "S256") {
      res.status(400).json({ error: "Only the S256 code_challenge_method is supported" });
      return;
    }

    const client = await db.query.mcpClientsTable.findFirst({
      where: eq(mcpClientsTable.clientId, String(clientId)),
    });
    if (!client) {
      res.status(400).json({ error: "Unknown client_id" });
      return;
    }
    // Server-side validation closes the open-redirect: we only ever redirect the
    // browser to a redirect_uri registered for this client, for both approve and deny.
    if (!client.redirectUris.includes(String(redirectUri))) {
      res.status(400).json({ error: "redirect_uri is not registered for this client" });
      return;
    }

    if (isDeny) {
      const denyUrl = new URL(String(redirectUri));
      denyUrl.searchParams.set("error", "access_denied");
      if (typeof state === "string" && state) denyUrl.searchParams.set("state", state);
      res.json({ redirectUrl: denyUrl.toString() });
      return;
    }

    const code = generateOpaqueToken();
    await db.insert(mcpAuthCodesTable).values({
      codeHash: hashToken(code),
      clientId: String(clientId),
      userId: req.userId!,
      redirectUri: String(redirectUri),
      codeChallenge: String(codeChallenge),
      codeChallengeMethod: "S256",
      scope: typeof scope === "string" && scope ? scope : MCP_SCOPE,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000),
    });

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "mcp.authorized",
      entityType: "mcp_client",
      entityId: client.clientId,
      summary: `Authorized MCP app "${client.clientName}"`,
      metadata: { clientName: client.clientName },
    });

    const url = new URL(String(redirectUri));
    url.searchParams.set("code", code);
    if (typeof state === "string" && state) url.searchParams.set("state", state);

    res.json({ redirectUrl: url.toString() });
  } catch (err) {
    req.log.error({ err }, "Authorization approval failed");
    res.status(500).json({ error: "Internal server error" });
  }
});
