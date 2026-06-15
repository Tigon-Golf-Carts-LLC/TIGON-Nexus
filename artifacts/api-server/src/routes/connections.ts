import { Router } from "express";
import { db, connectionsTable, platformCredentialsTable, usersTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { getAuth } from "@clerk/express";
import { requireAuth } from "../middlewares/requireAuth";
import { decrypt, encrypt, signPayload, verifyPayload } from "../lib/crypto";
import { writeAuditLog } from "../lib/auditLog";
import { logConnectionAnnotation } from "../lib/annotationService";

const router = Router();

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const ALLOWED_DOMAIN = "tigongolfcarts.com";
// OAuth state is only valid for a short window to limit replay.
const STATE_TTL_MS = 15 * 60 * 1000;

interface OAuthState {
  product: string;
  credentialPlatform: string;
  userId: number;
  redirectTo: string | null;
  ts: number;
}

// Accept a redirect target only when it is an exact same-origin URL (parsed,
// not prefix-matched, to avoid open redirects like https://origin.evil.tld).
// Returns the path+query of the validated target, or a safe default.
function safeAppRedirect(origin: string, redirectTo: string | null): string {
  const fallback = `${origin}/connections`;
  if (!redirectTo) return fallback;
  try {
    const url = new URL(redirectTo);
    if (url.origin !== origin) return fallback;
    return `${origin}${url.pathname}`;
  } catch {
    return fallback;
  }
}

// Google Analytics and Search Console are distinct products the user connects
// separately, but they share a single Google Cloud OAuth client (stored under
// the "google" credential record).
function credentialPlatformFor(product: string): string {
  if (product === "google_analytics" || product === "google_search_console") {
    return "google";
  }
  return product;
}

// Per-product OAuth scopes — each Google product requests only what it needs so
// the resulting connection reflects exactly one product.
function scopesFor(product: string): string[] {
  const base = [
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
  ];
  switch (product) {
    case "google_search_console":
      return ["https://www.googleapis.com/auth/webmasters.readonly", ...base];
    case "google_analytics":
      return ["https://www.googleapis.com/auth/analytics.readonly", ...base];
    case "youtube":
      return [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/yt-analytics.readonly",
        ...base,
      ];
    case "merchant_center":
      return ["https://www.googleapis.com/auth/content", ...base];
    default:
      return base;
  }
}

// Products that complete the OAuth code exchange server-side via Google.
const GOOGLE_PRODUCTS = new Set([
  "google_search_console",
  "google_analytics",
  "youtube",
  "merchant_center",
]);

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
    const { platform: product, redirectTo } = req.body as {
      platform: string;
      redirectTo?: string | null;
    };

    // The credential record may be shared across products (Google Analytics and
    // Search Console both use the single "google" OAuth client), while the
    // connection itself is recorded under the specific product the user clicked.
    const platform = credentialPlatformFor(product);

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, platform),
    });

    const tokenBasedPlatforms = ["cloudflare", "bing", "yandex"];
    if (!cred && !tokenBasedPlatforms.includes(platform)) {
      res.status(400).json({
        error:
          "Google isn't configured yet. An admin needs to add OAuth credentials under Settings → Platform Credentials before accounts can be connected.",
      });
      return;
    }

    const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
    const proto = req.get("x-forwarded-proto") || req.protocol || "https";
    const redirectUri = `${proto}://${host}/api/connections/oauth/callback`;

    // Signed so the callback can trust the contents (anti-CSRF / no tampering).
    const state = signPayload({
      product,
      credentialPlatform: platform,
      userId: req.userId!,
      redirectTo: redirectTo ?? null,
      ts: Date.now(),
    } satisfies OAuthState);

    let authUrl = "";

    if (GOOGLE_PRODUCTS.has(product)) {
      const clientId = cred ? decrypt(cred.clientIdEncrypted) : "";
      const scope = scopesFor(product).join(" ");
      authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth?` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `response_type=code&` +
        `scope=${encodeURIComponent(scope)}&` +
        // select_account lets a user pick a different Google login each time so
        // multiple GA / GSC accounts can be connected.
        `access_type=offline&prompt=${encodeURIComponent("consent select_account")}&` +
        `hd=${encodeURIComponent(ALLOWED_DOMAIN)}&` +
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

// OAuth redirect target. The browser lands here (a top-level GET that carries
// the Clerk session cookie) after the user authorizes on Google. We exchange
// the code for tokens, identify the Google account, enforce the company domain,
// and persist a connection. On any failure we redirect back to the app with an
// error reason rather than rendering raw JSON.
router.get("/connections/oauth/callback", async (req, res) => {
  const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const origin = `${proto}://${host}`;
  const redirectUri = `${origin}/api/connections/oauth/callback`;

  // Verify the signature before trusting anything in state (anti-tamper/CSRF).
  const parsed = verifyPayload<OAuthState>(String(req.query.state ?? ""));

  const appRedirect = safeAppRedirect(origin, parsed?.redirectTo ?? null);

  const fail = (reason: string) =>
    res.redirect(`${appRedirect}?connect=error&reason=${encodeURIComponent(reason)}`);

  try {
    if (req.query.error) return fail("denied");

    // A missing/invalid signature means tampered or forged state — reject.
    if (!parsed) return fail("state");
    if (Date.now() - parsed.ts > STATE_TTL_MS) return fail("state_expired");

    const code = String(req.query.code ?? "");
    if (!code) return fail("missing_code");

    const auth = getAuth(req);
    const clerkUserId = auth?.userId;
    if (!clerkUserId) return fail("auth");

    const user = await db.query.usersTable.findFirst({
      where: eq(usersTable.clerkId, clerkUserId),
    });
    if (!user) return fail("forbidden");

    // Bind the flow to the user who initiated it: the browser completing the
    // callback must be the same app user named in the signed state.
    if (parsed.userId !== user.id) return fail("user_mismatch");

    const product = parsed.product;
    const credentialPlatform = parsed.credentialPlatform ?? credentialPlatformFor(product);

    // Only Google products complete the code exchange server-side today.
    if (!GOOGLE_PRODUCTS.has(product)) return fail("unsupported");

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, credentialPlatform),
    });
    if (!cred) return fail("credentials");

    const clientId = decrypt(cred.clientIdEncrypted);
    const clientSecret = decrypt(cred.clientSecretEncrypted);

    // 1) Exchange the authorization code for access/refresh tokens.
    const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });
    if (!tokenResp.ok) {
      req.log.error(
        { status: tokenResp.status, body: await tokenResp.text() },
        "Google token exchange failed",
      );
      return fail("token_exchange");
    }
    const tokens = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokens.access_token) return fail("token_exchange");

    // 2) Identify the Google account and enforce the company domain.
    const infoResp = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoResp.ok) return fail("userinfo");
    const info = (await infoResp.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };

    const email = (info.email ?? "").toLowerCase();
    if (!email.endsWith(`@${ALLOWED_DOMAIN}`)) return fail("domain");

    // 3) Best-effort: count the account's properties/sites so the card shows a
    // real number. Never fatal — defaults to 0 if the listing call fails.
    let propertyCount = 0;
    try {
      if (product === "google_search_console") {
        const sitesResp = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        if (sitesResp.ok) {
          const data = (await sitesResp.json()) as { siteEntry?: unknown[] };
          propertyCount = data.siteEntry?.length ?? 0;
        }
      } else if (product === "google_analytics") {
        const propsResp = await fetch(
          "https://analyticsadmin.googleapis.com/v1beta/accountSummaries",
          { headers: { Authorization: `Bearer ${tokens.access_token}` } },
        );
        if (propsResp.ok) {
          const data = (await propsResp.json()) as {
            accountSummaries?: { propertySummaries?: unknown[] }[];
          };
          propertyCount =
            data.accountSummaries?.reduce(
              (sum, a) => sum + (a.propertySummaries?.length ?? 0),
              0,
            ) ?? 0;
        }
      }
    } catch (err) {
      req.log.warn({ err }, "Failed to count connection properties (non-fatal)");
    }

    const externalAccountId = info.sub ?? email;
    const expiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000)
      : null;

    // Upsert by (product, external account): re-authorizing the SAME Google
    // account refreshes that connection; a DIFFERENT account adds a new one, so
    // multiple GA / GSC accounts can be linked.
    const existing = await db.query.connectionsTable.findFirst({
      where: and(
        eq(connectionsTable.platform, product),
        eq(connectionsTable.externalAccountId, externalAccountId),
      ),
    });

    const values = {
      platform: product,
      userId: user.id,
      accountName: info.name || email,
      accountEmail: email,
      avatarUrl: info.picture ?? null,
      status: "connected" as const,
      accessTokenEncrypted: encrypt(tokens.access_token),
      refreshTokenEncrypted: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
      tokenExpiresAt: expiresAt,
      scopes: tokens.scope ?? scopesFor(product).join(" "),
      propertyCount,
      errorMessage: null,
      externalAccountId,
      updatedAt: new Date(),
    };

    let connectionId: number;
    if (existing) {
      const [updated] = await db
        .update(connectionsTable)
        .set(values)
        .where(eq(connectionsTable.id, existing.id))
        .returning();
      connectionId = updated.id;
    } else {
      const [inserted] = await db.insert(connectionsTable).values(values).returning();
      connectionId = inserted.id;
    }

    await writeAuditLog({
      actorUserId: user.id,
      actorEmail: user.email,
      action: existing ? "connection.reconnected" : "connection.connected",
      entityType: "connection",
      entityId: connectionId,
      summary: `${existing ? "Reconnected" : "Connected"} ${product} account "${values.accountName}"`,
      metadata: { platform: product, accountEmail: email },
    });

    await logConnectionAnnotation(
      existing ? "reconnected" : "connected",
      product,
      values.accountName,
    );

    return res.redirect(
      `${appRedirect}?connect=success&platform=${encodeURIComponent(product)}`,
    );
  } catch (err) {
    req.log.error({ err }, "OAuth callback failed");
    return fail("server_error");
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
