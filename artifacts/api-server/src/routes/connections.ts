import { Router } from "express";
import { db, connectionsTable, platformCredentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/requireAuth";
import { decrypt } from "../lib/crypto";
import { writeAuditLog } from "../lib/auditLog";
import { logConnectionAnnotation } from "../lib/annotationService";

const router = Router();

function formatConnection(c: typeof connectionsTable.$inferSelect) {
  return {
    id: c.id,
    platform: c.platform,
    accountName: c.accountName,
    accountEmail: c.accountEmail ?? null,
    avatarUrl: c.avatarUrl ?? null,
    status: c.status,
    propertyCount: c.propertyCount,
    lastSynced: c.lastSynced?.toISOString() ?? null,
    errorMessage: c.errorMessage ?? null,
    createdAt: c.createdAt.toISOString(),
    userId: c.userId,
  };
}

router.get("/connections", requireAuth, async (req, res) => {
  try {
    const connections = await db.select().from(connectionsTable).orderBy(connectionsTable.createdAt);
    res.json(connections.map(formatConnection));
  } catch (err) {
    req.log.error({ err }, "Failed to list connections");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/connections/oauth/initiate", requireAuth, async (req, res) => {
  try {
    const { platform: rawPlatform } = req.body as { platform: string };

    // Google Search Console and Google Analytics share a single Google OAuth
    // flow (combined webmasters + analytics scopes), so normalize both to the
    // "google" platform used for credential lookup and connection records.
    const platform =
      rawPlatform === "google_search_console" || rawPlatform === "google_analytics"
        ? "google"
        : rawPlatform;

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, platform),
    });

    const tokenBasedPlatforms = ["cloudflare", "bing", "yandex"];
    if (!cred && !tokenBasedPlatforms.includes(platform)) {
      res.status(400).json({ error: "Platform credentials not configured. Please ask your admin to set them up." });
      return;
    }

    const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
    const proto = req.get("x-forwarded-proto") || req.protocol || "https";
    const redirectUri = `${proto}://${host}/api/connections/oauth/callback`;

    const state = Buffer.from(
      JSON.stringify({ platform, userId: req.userId, ts: Date.now() }),
    ).toString("base64");

    let authUrl = "";

    // All Google-family platforms use the same OAuth endpoint, differing only
    // in the requested scopes. Each platform has its own credential record.
    const googleScopes: Record<string, string[]> = {
      google: [
        "https://www.googleapis.com/auth/webmasters.readonly",
        "https://www.googleapis.com/auth/analytics.readonly",
      ],
      youtube: [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/yt-analytics.readonly",
      ],
      merchant_center: ["https://www.googleapis.com/auth/content"],
    };

    if (platform in googleScopes) {
      const clientId = cred ? decrypt(cred.clientIdEncrypted) : "";
      const scope = [
        ...googleScopes[platform],
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/userinfo.profile",
      ].join(" ");
      authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth?` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `response_type=code&` +
        `scope=${encodeURIComponent(scope)}&` +
        `access_type=offline&prompt=consent&` +
        `hd=tigongolfcarts.com&` +
        `state=${encodeURIComponent(state)}`;
    } else if (platform === "meta") {
      const clientId = cred ? decrypt(cred.clientIdEncrypted) : "";
      authUrl =
        `https://www.facebook.com/v19.0/dialog/oauth?` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `scope=pages_read_engagement,read_insights&` +
        `state=${encodeURIComponent(state)}`;
    } else if (platform === "linkedin") {
      const clientId = cred ? decrypt(cred.clientIdEncrypted) : "";
      const scope = ["openid", "profile", "email", "w_member_social"].join(" ");
      authUrl =
        `https://www.linkedin.com/oauth/v2/authorization?` +
        `response_type=code&` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `scope=${encodeURIComponent(scope)}&` +
        `state=${encodeURIComponent(state)}`;
    } else if (platform === "x") {
      const clientId = cred ? decrypt(cred.clientIdEncrypted) : "";
      const scope = ["tweet.read", "tweet.write", "users.read", "offline.access"].join(" ");
      authUrl =
        `https://twitter.com/i/oauth2/authorize?` +
        `response_type=code&` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `scope=${encodeURIComponent(scope)}&` +
        `code_challenge=${encodeURIComponent(state)}&code_challenge_method=plain&` +
        `state=${encodeURIComponent(state)}`;
    } else {
      authUrl = `/connections?platform=${platform}&manual=true`;
    }

    res.json({ authUrl, state });
  } catch (err) {
    req.log.error({ err }, "Failed to initiate OAuth");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/connections/:connectionId", requireAuth, async (req, res) => {
  try {
    const connectionId = Number(req.params.connectionId);

    const connection = await db.query.connectionsTable.findFirst({
      where: eq(connectionsTable.id, connectionId),
    });

    if (!connection) {
      res.status(404).json({ error: "Connection not found" });
      return;
    }

    if (connection.userId !== req.userId && req.userRole !== "admin") {
      res.status(403).json({ error: "Not authorized to delete this connection" });
      return;
    }

    await db.delete(connectionsTable).where(eq(connectionsTable.id, connectionId));

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "connection.disconnected",
      entityType: "connection",
      entityId: connectionId,
      summary: `Disconnected ${connection.platform} account "${connection.accountName}"`,
      metadata: { platform: connection.platform },
    });

    await logConnectionAnnotation(
      "disconnected",
      connection.platform,
      connection.accountName,
    );

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete connection");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/connections/:connectionId/refresh", requireAuth, async (req, res) => {
  try {
    const connectionId = Number(req.params.connectionId);

    const connection = await db.query.connectionsTable.findFirst({
      where: eq(connectionsTable.id, connectionId),
    });

    if (!connection) {
      res.status(404).json({ error: "Connection not found" });
      return;
    }

    const [updated] = await db
      .update(connectionsTable)
      .set({ status: "connected", errorMessage: null, updatedAt: new Date() })
      .where(eq(connectionsTable.id, connectionId))
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "connection.reconnected",
      entityType: "connection",
      entityId: connectionId,
      summary: `Reconnected ${updated.platform} account "${updated.accountName}"`,
      metadata: { platform: updated.platform },
    });

    await logConnectionAnnotation(
      "reconnected",
      updated.platform,
      updated.accountName,
    );

    res.json(formatConnection(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to refresh connection");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
