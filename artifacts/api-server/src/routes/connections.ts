import { Router } from "express";
import { db, connectionsTable, platformCredentialsTable, usersTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { getAuth } from "@clerk/express";
import { requireAuth } from "../middlewares/requireAuth";
import {
  decrypt,
  encrypt,
  signPayload,
  verifyPayload,
  randomUrlToken,
  pkceChallengeS256,
} from "../lib/crypto";
import { writeAuditLog } from "../lib/auditLog";
import { logConnectionAnnotation } from "../lib/annotationService";

const router = Router();

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
// OAuth state is only valid for a short window to limit replay.
const STATE_TTL_MS = 15 * 60 * 1000;

interface OAuthState {
  product: string;
  credentialPlatform: string;
  userId: number;
  redirectTo: string | null;
  ts: number;
  // PKCE code_verifier, only populated for providers that require PKCE (X).
  // Carried inside the HMAC-signed state so the callback can recover it without
  // server-side session storage; the auth URL sends only the S256 challenge.
  codeVerifier?: string;
}

// Normalized account shape every OAuth provider resolves to, so the callback can
// persist a connection with one shared upsert regardless of provider.
interface NormalizedAccount {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  scope: string | null;
  externalAccountId: string;
  accountName: string;
  accountEmail: string | null;
  avatarUrl: string | null;
  propertyCount: number;
}

type ProviderResult = { account: NormalizedAccount } | { error: string };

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

// The Google products (Analytics, Search Console, YouTube, Merchant Center) are
// distinct products the user connects separately, but they all share a single
// Google Cloud OAuth client (stored under the "google" credential record).
function credentialPlatformFor(product: string): string {
  // All Google products (GA / GSC / YouTube / Merchant Center) share ONE
  // `google` OAuth client credential row — only the requested scopes differ.
  if (
    product === "google_analytics" ||
    product === "google_search_console" ||
    product === "youtube" ||
    product === "merchant_center"
  ) {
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

// ─── Token refresh helper ────────────────────────────────────────────────────
// Google access tokens expire in ~1 hour.  Before any outbound Google API call
// we check the stored expiry and, if the token is about to expire (or already
// has), use the stored refresh_token to obtain a fresh one and persist it.
// Returns the valid access token string, or throws if refresh fails.
async function getFreshGoogleAccessToken(
  connection: typeof connectionsTable.$inferSelect,
): Promise<string> {
  const accessToken = decrypt(connection.accessTokenEncrypted);

  // If expiry is not set, or still has >5 min left, use the stored token as-is.
  const BUFFER_MS = 5 * 60 * 1000;
  if (!connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() - Date.now() > BUFFER_MS) {
    return accessToken;
  }

  // Token is expired or will expire imminently — try to refresh.
  if (!connection.refreshTokenEncrypted) {
    // No refresh token stored: caller must re-connect.
    throw new Error("Access token expired and no refresh token stored");
  }
  const refreshToken = decrypt(connection.refreshTokenEncrypted);

  const cred = await db.query.platformCredentialsTable.findFirst({
    where: eq(platformCredentialsTable.platform, "google"),
  });
  if (!cred) throw new Error("Google OAuth credentials not configured");

  const clientId = decrypt(cred.clientIdEncrypted);
  const clientSecret = decrypt(cred.clientSecretEncrypted);

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Google token refresh failed (${resp.status}): ${body}`);
  }

  const data = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };
  if (!data.access_token) throw new Error("Google token refresh: no access_token in response");

  const expiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000)
    : null;

  // Persist the new token (and updated refresh token if Google rotated it).
  await db
    .update(connectionsTable)
    .set({
      accessTokenEncrypted: encrypt(data.access_token),
      ...(data.refresh_token
        ? { refreshTokenEncrypted: encrypt(data.refresh_token) }
        : {}),
      tokenExpiresAt: expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(connectionsTable.id, connection.id));

  return data.access_token;
}

// OAuth providers other than Google that complete a real code exchange.
const OAUTH_PRODUCTS = new Set([...GOOGLE_PRODUCTS, "meta", "linkedin", "x"]);

// Platforms that authenticate with a pasted API token instead of OAuth. The
// data they feed is seeded, but the connection (and its encrypted token) is
// real and created via POST /connections/token.
const TOKEN_PLATFORM_LABELS: Record<string, string> = {
  cloudflare: "Cloudflare",
  bing: "Bing Webmaster",
  yandex: "Yandex Webmaster",
  google_ads: "Google Ads",
  microsoft_ads: "Microsoft Advertising",
  callrail: "CallRail",
  google_business: "Google Business Profile",
};
const TOKEN_PLATFORMS = new Set(Object.keys(TOKEN_PLATFORM_LABELS));

// ── Provider-specific OAuth code exchanges ──────────────────────────────────
// Each resolves the authorization code into a NormalizedAccount or a coded
// error string the callback maps to a user-facing message.

async function exchangeGoogle(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  product: string,
  log: { error: (o: unknown, m: string) => void; warn: (o: unknown, m: string) => void },
): Promise<ProviderResult> {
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
    log.error(
      { status: tokenResp.status, body: await tokenResp.text() },
      "Google token exchange failed",
    );
    return { error: "token_exchange" };
  }
  const tokens = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokens.access_token) return { error: "token_exchange" };

  const infoResp = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoResp.ok) return { error: "userinfo" };
  const info = (await infoResp.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };

  // No domain restriction on connected Google accounts: the team needs to link
  // arbitrary Gmail / Workspace accounts (e.g. tigongolfcarts@gmail.com,
  // marketing.tigongolfcarts@gmail.com) as data sources. The company-domain
  // restriction still applies to app SIGN-IN (see routes/me.ts) and the MCP
  // connector — it just does not gate which Google accounts can be connected.
  const email = (info.email ?? "").toLowerCase();

  // Best-effort: count the account's properties/sites so the card shows a real
  // number. Never fatal — defaults to 0 if the listing call fails.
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
    log.warn({ err }, "Failed to count connection properties (non-fatal)");
  }

  return {
    account: {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      expiresIn: tokens.expires_in ?? null,
      scope: tokens.scope ?? scopesFor(product).join(" "),
      externalAccountId: info.sub ?? email,
      accountName: info.name || email,
      accountEmail: email,
      avatarUrl: info.picture ?? null,
      propertyCount,
    },
  };
}

async function exchangeMeta(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  log: { error: (o: unknown, m: string) => void },
): Promise<ProviderResult> {
  const tokenUrl =
    `https://graph.facebook.com/v19.0/oauth/access_token?` +
    `client_id=${encodeURIComponent(clientId)}&` +
    `redirect_uri=${encodeURIComponent(redirectUri)}&` +
    `client_secret=${encodeURIComponent(clientSecret)}&` +
    `code=${encodeURIComponent(code)}`;
  const tokenResp = await fetch(tokenUrl);
  if (!tokenResp.ok) {
    log.error(
      { status: tokenResp.status, body: await tokenResp.text() },
      "Meta token exchange failed",
    );
    return { error: "token_exchange" };
  }
  const tokens = (await tokenResp.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokens.access_token) return { error: "token_exchange" };

  const infoResp = await fetch(
    `https://graph.facebook.com/me?fields=id,name,email,picture&access_token=${encodeURIComponent(tokens.access_token)}`,
  );
  if (!infoResp.ok) return { error: "userinfo" };
  const info = (await infoResp.json()) as {
    id?: string;
    name?: string;
    email?: string;
    picture?: { data?: { url?: string } };
  };
  if (!info.id) return { error: "userinfo" };

  return {
    account: {
      accessToken: tokens.access_token,
      refreshToken: null,
      expiresIn: tokens.expires_in ?? null,
      scope: null,
      externalAccountId: info.id,
      accountName: info.name || `Meta ${info.id}`,
      accountEmail: info.email ?? null,
      avatarUrl: info.picture?.data?.url ?? null,
      propertyCount: 0,
    },
  };
}

async function exchangeLinkedIn(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  log: { error: (o: unknown, m: string) => void },
): Promise<ProviderResult> {
  const tokenResp = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  });
  if (!tokenResp.ok) {
    log.error(
      { status: tokenResp.status, body: await tokenResp.text() },
      "LinkedIn token exchange failed",
    );
    return { error: "token_exchange" };
  }
  const tokens = (await tokenResp.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokens.access_token) return { error: "token_exchange" };

  const infoResp = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoResp.ok) return { error: "userinfo" };
  const info = (await infoResp.json()) as {
    sub?: string;
    name?: string;
    email?: string;
    picture?: string;
  };
  if (!info.sub) return { error: "userinfo" };

  return {
    account: {
      accessToken: tokens.access_token,
      refreshToken: null,
      expiresIn: tokens.expires_in ?? null,
      scope: tokens.scope ?? null,
      externalAccountId: info.sub,
      accountName: info.name || `LinkedIn ${info.sub}`,
      accountEmail: info.email ?? null,
      avatarUrl: info.picture ?? null,
      propertyCount: 0,
    },
  };
}

async function exchangeX(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  codeVerifier: string,
  log: { error: (o: unknown, m: string) => void },
): Promise<ProviderResult> {
  // X requires PKCE; confidential clients also send HTTP Basic auth.
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const tokenResp = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      client_id: clientId,
    }).toString(),
  });
  if (!tokenResp.ok) {
    log.error(
      { status: tokenResp.status, body: await tokenResp.text() },
      "X token exchange failed",
    );
    return { error: "token_exchange" };
  }
  const tokens = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokens.access_token) return { error: "token_exchange" };

  const infoResp = await fetch(
    "https://api.x.com/2/users/me?user.fields=profile_image_url",
    { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  );
  if (!infoResp.ok) return { error: "userinfo" };
  const info = (await infoResp.json()) as {
    data?: { id?: string; name?: string; username?: string; profile_image_url?: string };
  };
  if (!info.data?.id) return { error: "userinfo" };

  return {
    account: {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      expiresIn: tokens.expires_in ?? null,
      scope: tokens.scope ?? null,
      externalAccountId: info.data.id,
      accountName: info.data.name || (info.data.username ? `@${info.data.username}` : `X ${info.data.id}`),
      accountEmail: null,
      avatarUrl: info.data.profile_image_url ?? null,
      propertyCount: 0,
    },
  };
}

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

    // Token-based platforms don't use OAuth — they connect via /connections/token.
    if (TOKEN_PLATFORMS.has(product)) {
      res.status(400).json({
        error: "This platform connects with an API token, not OAuth. Use the token connect flow.",
      });
      return;
    }

    if (!OAUTH_PRODUCTS.has(product)) {
      res.status(400).json({ error: `Unknown OAuth platform: ${product}` });
      return;
    }

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, platform),
    });

    if (!cred) {
      res.status(400).json({
        error:
          "This platform isn't configured yet. An admin needs to add OAuth credentials under Settings → Platform Credentials before accounts can be connected.",
      });
      return;
    }

    const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
    const proto = req.get("x-forwarded-proto") || req.protocol || "https";
    const redirectUri = `${proto}://${host}/api/connections/oauth/callback`;

    // X requires PKCE: generate a verifier carried inside the signed state and
    // send only the S256 challenge in the auth URL.
    const codeVerifier = product === "x" ? randomUrlToken(32) : undefined;

    // Signed so the callback can trust the contents (anti-CSRF / no tampering).
    const state = signPayload({
      product,
      credentialPlatform: platform,
      userId: req.userId!,
      redirectTo: redirectTo ?? null,
      ts: Date.now(),
      ...(codeVerifier ? { codeVerifier } : {}),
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
        // multiple GA / GSC accounts can be connected. No `hd` param — any
        // Gmail / Workspace account is allowed, not just the company domain.
        `access_type=offline&prompt=${encodeURIComponent("consent select_account")}&` +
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
      const challenge = pkceChallengeS256(codeVerifier!);
      authUrl =
        `https://twitter.com/i/oauth2/authorize?` +
        `response_type=code&` +
        `client_id=${encodeURIComponent(clientId)}&` +
        `redirect_uri=${encodeURIComponent(redirectUri)}&` +
        `scope=${encodeURIComponent(scope)}&` +
        `code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&` +
        `state=${encodeURIComponent(state)}`;
    }

    res.json({ authUrl, state });
  } catch (err) {
    req.log.error({ err }, "Failed to initiate OAuth");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Connect a token-based platform (no OAuth). The admin/user pastes an API token
// which we validate where a provider exposes a token-check endpoint (Cloudflare),
// encrypt at rest, and persist as a real connection. Downstream platform data is
// seeded, but the connection and its stored credential are real.
router.post("/connections/token", requireAuth, async (req, res) => {
  try {
    const { platform, apiToken, accountLabel } = req.body as {
      platform: string;
      apiToken: string;
      accountLabel?: string | null;
    };

    if (!TOKEN_PLATFORMS.has(platform)) {
      res.status(400).json({ error: `Unsupported token platform: ${platform}` });
      return;
    }

    const token = typeof apiToken === "string" ? apiToken.trim() : "";
    if (!token) {
      res.status(400).json({ error: "An API token is required to connect this platform." });
      return;
    }

    // Live validation where the provider supports it. Cloudflare exposes an
    // official token-verify endpoint; use it to reject bad tokens up front and to
    // count zones. Other token platforms have no uniform verify endpoint, so we
    // presence-check the token, encrypt it, and mark the connection connected.
    let propertyCount = 0;
    if (platform === "cloudflare") {
      try {
        const verifyResp = await fetch(
          "https://api.cloudflare.com/client/v4/user/tokens/verify",
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const verifyJson = (await verifyResp.json().catch(() => null)) as {
          result?: { status?: string };
          success?: boolean;
        } | null;
        if (!verifyResp.ok || verifyJson?.result?.status !== "active") {
          res.status(400).json({
            error: "The Cloudflare API token was rejected. Check the token and its permissions.",
          });
          return;
        }
        const zonesResp = await fetch(
          "https://api.cloudflare.com/client/v4/zones?per_page=1",
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (zonesResp.ok) {
          const zonesJson = (await zonesResp.json()) as {
            result_info?: { total_count?: number };
          };
          propertyCount = zonesJson.result_info?.total_count ?? 0;
        }
      } catch (err) {
        req.log.error({ err }, "Cloudflare token verification failed");
        res.status(400).json({ error: "Couldn't reach Cloudflare to verify the token." });
        return;
      }
    }

    const label = (accountLabel?.trim() || "").slice(0, 120) || TOKEN_PLATFORM_LABELS[platform];
    // One connection per (platform, label): reconnecting under the same label
    // refreshes; a different label adds another account.
    const externalAccountId = label;

    const existing = await db.query.connectionsTable.findFirst({
      where: and(
        eq(connectionsTable.platform, platform),
        eq(connectionsTable.externalAccountId, externalAccountId),
      ),
    });

    const values = {
      platform,
      userId: req.userId!,
      accountName: label,
      accountEmail: null,
      avatarUrl: null,
      status: "connected" as const,
      accessTokenEncrypted: encrypt(token),
      refreshTokenEncrypted: null,
      tokenExpiresAt: null,
      scopes: null,
      propertyCount,
      errorMessage: null,
      externalAccountId,
      updatedAt: new Date(),
    };

    let connection: typeof connectionsTable.$inferSelect;
    if (existing) {
      [connection] = await db
        .update(connectionsTable)
        .set(values)
        .where(eq(connectionsTable.id, existing.id))
        .returning();
    } else {
      [connection] = await db.insert(connectionsTable).values(values).returning();
    }

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: existing ? "connection.reconnected" : "connection.connected",
      entityType: "connection",
      entityId: connection.id,
      summary: `${existing ? "Reconnected" : "Connected"} ${platform} account "${label}"`,
      metadata: { platform },
    });

    await logConnectionAnnotation(existing ? "reconnected" : "connected", platform, label);

    res.json(formatConnection(connection));
  } catch (err) {
    req.log.error({ err }, "Failed to connect token-based platform");
    res.status(500).json({ error: "Internal server error" });
  }
});

// OAuth redirect target. The browser lands here (a top-level GET that carries
// the Clerk session cookie) after the user authorizes on Google. We exchange
// the code for tokens, identify the Google account (no company-domain gate —
// any Gmail / Workspace account may be connected), and persist a connection.
// On any failure we redirect back to the app with an error reason rather than
// rendering raw JSON.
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

    // Only recognized OAuth providers complete the code exchange server-side.
    if (!OAUTH_PRODUCTS.has(product)) return fail("unsupported");

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, credentialPlatform),
    });
    if (!cred) return fail("credentials");

    const clientId = decrypt(cred.clientIdEncrypted);
    const clientSecret = decrypt(cred.clientSecretEncrypted);

    // Dispatch to the provider-specific exchange, each resolving to a normalized
    // account (or a coded error that maps to a user-facing message).
    let result: ProviderResult;
    if (GOOGLE_PRODUCTS.has(product)) {
      result = await exchangeGoogle(clientId, clientSecret, code, redirectUri, product, req.log);
    } else if (product === "meta") {
      result = await exchangeMeta(clientId, clientSecret, code, redirectUri, req.log);
    } else if (product === "linkedin") {
      result = await exchangeLinkedIn(clientId, clientSecret, code, redirectUri, req.log);
    } else if (product === "x") {
      if (!parsed.codeVerifier) return fail("state");
      result = await exchangeX(
        clientId,
        clientSecret,
        code,
        redirectUri,
        parsed.codeVerifier,
        req.log,
      );
    } else {
      return fail("unsupported");
    }

    if ("error" in result) return fail(result.error);
    const account = result.account;

    const externalAccountId = account.externalAccountId;
    const expiresAt = account.expiresIn
      ? new Date(Date.now() + account.expiresIn * 1000)
      : null;

    // Upsert by (product, external account): re-authorizing the SAME account
    // refreshes that connection; a DIFFERENT account adds a new one, so multiple
    // accounts per platform can be linked.
    const existing = await db.query.connectionsTable.findFirst({
      where: and(
        eq(connectionsTable.platform, product),
        eq(connectionsTable.externalAccountId, externalAccountId),
      ),
    });

    const values = {
      platform: product,
      userId: user.id,
      accountName: account.accountName || account.accountEmail || product,
      accountEmail: account.accountEmail,
      avatarUrl: account.avatarUrl,
      status: "connected" as const,
      accessTokenEncrypted: encrypt(account.accessToken),
      refreshTokenEncrypted: account.refreshToken ? encrypt(account.refreshToken) : null,
      tokenExpiresAt: expiresAt,
      scopes: account.scope,
      propertyCount: account.propertyCount,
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
      metadata: { platform: product, accountEmail: account.accountEmail },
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

// Reconnect using the stored (encrypted) token — no need to re-enter it.
// For Cloudflare we re-validate the token live; for other token platforms we
// simply clear the error and mark connected again. OAuth platforms are not
// supported here — they need a fresh browser redirect.
router.post("/connections/:connectionId/reconnect", requireAuth, async (req, res) => {
  try {
    const connectionId = Number(req.params.connectionId);

    const connection = await db.query.connectionsTable.findFirst({
      where: eq(connectionsTable.id, connectionId),
    });

    if (!connection) {
      res.status(404).json({ error: "Connection not found" });
      return;
    }

    if (!TOKEN_PLATFORMS.has(connection.platform)) {
      res.status(400).json({
        error: "This connection uses OAuth — please reconnect via the provider's authorization flow.",
      });
      return;
    }

    const token = decrypt(connection.accessTokenEncrypted);

    let propertyCount = connection.propertyCount;
    let errorMessage: string | null = null;

    // Re-validate where the provider supports it.
    if (connection.platform === "cloudflare") {
      try {
        const verifyResp = await fetch(
          "https://api.cloudflare.com/client/v4/user/tokens/verify",
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const verifyJson = (await verifyResp.json().catch(() => null)) as {
          result?: { status?: string };
          success?: boolean;
        } | null;
        if (!verifyResp.ok || verifyJson?.result?.status !== "active") {
          res.status(422).json({
            error:
              "The stored Cloudflare token is no longer valid. Please disconnect and reconnect with a new token.",
          });
          return;
        }
        const zonesResp = await fetch(
          "https://api.cloudflare.com/client/v4/zones?per_page=1",
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (zonesResp.ok) {
          const zonesJson = (await zonesResp.json()) as {
            result_info?: { total_count?: number };
          };
          propertyCount = zonesJson.result_info?.total_count ?? propertyCount;
        }
      } catch (err) {
        req.log.error({ err }, "Cloudflare token re-validation failed");
        res.status(422).json({ error: "Couldn't reach Cloudflare to verify the token." });
        return;
      }
    }

    const [updated] = await db
      .update(connectionsTable)
      .set({
        status: "connected",
        errorMessage,
        propertyCount,
        updatedAt: new Date(),
      })
      .where(eq(connectionsTable.id, connectionId))
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "connection.reconnected",
      entityType: "connection",
      entityId: connectionId,
      summary: `Reconnected ${updated.platform} account "${updated.accountName}" using stored credentials`,
      metadata: { platform: updated.platform },
    });

    await logConnectionAnnotation("reconnected", updated.platform, updated.accountName);

    res.json(formatConnection(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to reconnect connection");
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

// ─── Per-connection channel / account discovery ───────────────────────────────

router.get("/connections/:connectionId/youtube-channels", requireAuth, async (req, res) => {
  try {
    const connectionId = Number(req.params.connectionId);
    const connection = await db.query.connectionsTable.findFirst({
      where: eq(connectionsTable.id, connectionId),
    });
    if (!connection) {
      res.status(404).json({ error: "Connection not found" });
      return;
    }
    if (connection.platform !== "youtube") {
      res.status(400).json({ error: "Connection is not a YouTube connection" });
      return;
    }

    let accessToken: string;
    try {
      accessToken = await getFreshGoogleAccessToken(connection);
    } catch (refreshErr) {
      req.log.warn({ err: refreshErr }, "YouTube token refresh failed");
      res.status(502).json({ error: "YouTube token expired — please reconnect this account in Connections." });
      return;
    }
    const resp = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true&maxResults=50",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!resp.ok) {
      const body = await resp.text();
      req.log.warn({ status: resp.status, body }, "YouTube channels API call failed");
      res.status(502).json({ error: "Failed to fetch YouTube channels — please reconnect this account in Connections." });
      return;
    }
    const data = (await resp.json()) as {
      items?: {
        id?: string;
        snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
        statistics?: { subscriberCount?: string };
      }[];
    };
    const channels = (data.items ?? []).map((item) => ({
      id: item.id ?? "",
      title: item.snippet?.title ?? "",
      customUrl: item.snippet?.customUrl ?? null,
      subscriberCount: Number(item.statistics?.subscriberCount ?? 0),
      thumbnailUrl: item.snippet?.thumbnails?.default?.url ?? null,
    }));
    res.json(channels);
  } catch (err) {
    req.log.error({ err }, "Failed to list YouTube channels for connection");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/connections/:connectionId/merchant-accounts", requireAuth, async (req, res) => {
  try {
    const connectionId = Number(req.params.connectionId);
    const connection = await db.query.connectionsTable.findFirst({
      where: eq(connectionsTable.id, connectionId),
    });
    if (!connection) {
      res.status(404).json({ error: "Connection not found" });
      return;
    }
    if (connection.platform !== "merchant_center") {
      res.status(400).json({ error: "Connection is not a Merchant Center connection" });
      return;
    }

    let accessToken: string;
    try {
      accessToken = await getFreshGoogleAccessToken(connection);
    } catch (refreshErr) {
      req.log.warn({ err: refreshErr }, "Merchant Center token refresh failed");
      res.status(502).json({ error: "Merchant Center token expired — please reconnect this account in Connections." });
      return;
    }
    const resp = await fetch(
      "https://www.googleapis.com/content/v2.1/accounts/authinfo",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!resp.ok) {
      const body = await resp.text();
      req.log.warn({ status: resp.status, body }, "Merchant Center authinfo API call failed");
      res.status(502).json({ error: "Failed to fetch Merchant accounts — please reconnect this account in Connections." });
      return;
    }
    const data = (await resp.json()) as {
      accountIdentifiers?: { merchantId?: string; aggregatorId?: string }[];
    };
    const accounts = (data.accountIdentifiers ?? [])
      .map((item) => ({
        id: item.merchantId ?? item.aggregatorId ?? "",
        name: `Merchant Account ${item.merchantId ?? item.aggregatorId ?? ""}`,
      }))
      .filter((a) => a.id !== "");
    res.json(accounts);
  } catch (err) {
    req.log.error({ err }, "Failed to list Merchant accounts for connection");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
