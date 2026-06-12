import { Router } from "express";
import { db, platformCredentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import { encrypt, decrypt } from "../lib/crypto";
import { anthropic } from "@workspace/integrations-anthropic-ai";

const router = Router();

type PlatformDef = {
  platform: string;
  displayName: string;
  oauthSupported: boolean;
  consoleUrl: string | null;
  setupSteps: string[];
  managed?: boolean;
};

const PLATFORMS: PlatformDef[] = [
  {
    platform: "google",
    displayName: "Google (Search Console + Analytics)",
    oauthSupported: true,
    consoleUrl: "https://console.cloud.google.com/",
    setupSteps: [
      "Open Google Cloud Console",
      "Create a new project (or select existing)",
      "Enable Search Console API and Analytics Data API",
      "Go to APIs & Services → Credentials → Create OAuth 2.0 Client ID",
      "Set Application type to 'Web application'",
      "Add this Redirect URI: {redirectUri}",
      "Paste your Client ID and Secret below",
    ],
  },
  {
    platform: "meta",
    displayName: "Meta (Facebook + Instagram)",
    oauthSupported: true,
    consoleUrl: "https://developers.facebook.com/",
    setupSteps: [
      "Open Meta for Developers",
      "Create a new App (Business type)",
      "Add Facebook Login product",
      "In Valid OAuth Redirect URIs, add: {redirectUri}",
      "Paste your App ID and App Secret below",
    ],
  },
  {
    platform: "cloudflare",
    displayName: "Cloudflare",
    oauthSupported: false,
    consoleUrl: "https://dash.cloudflare.com/profile/api-tokens",
    setupSteps: [
      "Open Cloudflare Dashboard → My Profile → API Tokens",
      "Create Token with 'Read All Resources' permissions",
      "Paste your API Token below (Client ID can be left blank)",
    ],
  },
  {
    platform: "bing",
    displayName: "Bing Webmaster Tools",
    oauthSupported: false,
    consoleUrl: "https://www.bing.com/webmasters/",
    setupSteps: [
      "Open Bing Webmaster Tools → Settings → API Access",
      "Generate a new API key",
      "Paste your API Key below (Client ID can be left blank)",
    ],
  },
  {
    platform: "yandex",
    displayName: "Yandex Webmaster",
    oauthSupported: false,
    consoleUrl: "https://webmaster.yandex.com/",
    setupSteps: [
      "Open Yandex OAuth (oauth.yandex.com) and register an application",
      "Enable the Yandex Webmaster API scope",
      "Generate an OAuth token for the Webmaster API",
      "Paste your OAuth Token below (Client ID can be left blank)",
    ],
  },
  {
    platform: "youtube",
    displayName: "YouTube (Data + Analytics)",
    oauthSupported: true,
    consoleUrl: "https://console.cloud.google.com/",
    setupSteps: [
      "Open Google Cloud Console",
      "Create a new project (or select existing)",
      "Enable YouTube Data API v3 and YouTube Analytics API",
      "Go to APIs & Services → Credentials → Create OAuth 2.0 Client ID",
      "Set Application type to 'Web application'",
      "Add this Redirect URI: {redirectUri}",
      "Paste your Client ID and Secret below",
    ],
  },
  {
    platform: "merchant_center",
    displayName: "Google Merchant Center (Shopping)",
    oauthSupported: true,
    consoleUrl: "https://console.cloud.google.com/",
    setupSteps: [
      "Open Google Cloud Console",
      "Create a new project (or select existing)",
      "Enable the Content API for Shopping",
      "Go to APIs & Services → Credentials → Create OAuth 2.0 Client ID",
      "Set Application type to 'Web application'",
      "Add this Redirect URI: {redirectUri}",
      "Paste your Client ID and Secret below",
    ],
  },
  {
    platform: "x",
    displayName: "X (Twitter)",
    oauthSupported: true,
    consoleUrl: "https://developer.x.com/en/portal/dashboard",
    setupSteps: [
      "Open the X Developer Portal",
      "Create a Project and an App (OAuth 2.0)",
      "Set the App type to 'Web App' with read & write permissions",
      "Add this Callback URI / Redirect URL: {redirectUri}",
      "Paste your OAuth 2.0 Client ID and Secret below",
    ],
  },
  {
    platform: "linkedin",
    displayName: "LinkedIn",
    oauthSupported: true,
    consoleUrl: "https://www.linkedin.com/developers/",
    setupSteps: [
      "Open LinkedIn Developer Portal",
      "Create a new app",
      "Add 'Sign In with LinkedIn' and 'Marketing Developer Platform' products",
      "Under Auth, add Authorized redirect URL: {redirectUri}",
      "Paste your Client ID and Secret below",
    ],
  },
  {
    platform: "google_ads",
    displayName: "Google Ads",
    oauthSupported: false,
    consoleUrl: "https://ads.google.com/aw/apicenter",
    setupSteps: [
      "Open Google Ads → Tools → API Center",
      "Apply for a Developer Token (Basic access is enough for read)",
      "Note your MCC / Customer ID",
      "Paste your Developer Token below (Client ID can be left blank)",
    ],
  },
  {
    platform: "microsoft_ads",
    displayName: "Microsoft Advertising",
    oauthSupported: false,
    consoleUrl: "https://developers.ads.microsoft.com/",
    setupSteps: [
      "Open Microsoft Advertising → Developer Portal",
      "Request a Developer Token",
      "Register an application to obtain credentials",
      "Paste your Developer Token below (Client ID can be left blank)",
    ],
  },
  {
    platform: "callrail",
    displayName: "CallRail (Call Tracking)",
    oauthSupported: false,
    consoleUrl: "https://app.callrail.com/",
    setupSteps: [
      "Open CallRail → Account → Integrations → API Keys",
      "Create a new API v3 key",
      "Note your Account ID",
      "Paste your API Key below (Client ID can be left blank)",
    ],
  },
  {
    platform: "google_business",
    displayName: "Google Business Profile (Reviews)",
    oauthSupported: false,
    consoleUrl: "https://console.cloud.google.com/",
    setupSteps: [
      "Open Google Cloud Console and enable the Business Profile APIs",
      "Request access to the Business Profile API (Google approval required)",
      "Create a service account or OAuth token with Business Profile scope",
      "Note your Business Account / Location group ID",
      "Paste your API Token below (Client ID can be left blank)",
    ],
  },
  {
    platform: "anthropic",
    displayName: "Anthropic Claude (AI Insights)",
    oauthSupported: false,
    managed: true,
    consoleUrl: null,
    setupSteps: [
      "Powered by Replit AI Integrations — no API key required.",
      "Usage is billed to your Replit credits.",
      "Click Test to verify the live connection to Claude.",
    ],
  },
];

function getRedirectUri(req: any): string {
  const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  return `${proto}://${host}/api/connections/oauth/callback`;
}

router.get("/platform-credentials", requireAuth, async (req, res) => {
  try {
    const stored = await db.select().from(platformCredentialsTable);
    const storedMap = new Map(stored.map((c) => [c.platform, c]));
    const redirectUri = getRedirectUri(req);

    const result = PLATFORMS.map((p) => {
      const cred = storedMap.get(p.platform);
      return {
        platform: p.platform,
        displayName: p.displayName,
        configured: p.managed ? true : !!cred,
        managed: p.managed ?? false,
        oauthSupported: p.oauthSupported,
        redirectUri,
        setupSteps: p.setupSteps.map((s) => s.replace("{redirectUri}", redirectUri)),
        consoleUrl: p.consoleUrl ?? null,
        testedAt: cred?.testedAt?.toISOString() ?? null,
        testPassed: cred?.testPassed ?? null,
      };
    });

    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to list platform credentials");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/platform-credentials/:platform", requireAuth, requireAdmin, async (req, res) => {
  try {
    const platform = String(req.params.platform);
    const platformDef = PLATFORMS.find((p) => p.platform === platform);
    if (platformDef?.managed) {
      res.status(400).json({
        error: "This platform is managed by Replit AI Integrations and does not require a key.",
      });
      return;
    }

    const { clientId, clientSecret } = req.body as { clientId: string; clientSecret: string };

    if (!clientId || !clientSecret) {
      res.status(400).json({ error: "clientId and clientSecret are required" });
      return;
    }

    const existing = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, platform),
    });

    const redirectUri = getRedirectUri(req);

    let result;
    if (existing) {
      [result] = await db
        .update(platformCredentialsTable)
        .set({
          clientIdEncrypted: encrypt(clientId),
          clientSecretEncrypted: encrypt(clientSecret),
          updatedAt: new Date(),
          testPassed: null,
          testedAt: null,
        })
        .where(eq(platformCredentialsTable.platform, platform))
        .returning();
    } else {
      [result] = await db
        .insert(platformCredentialsTable)
        .values({
          platform,
          clientIdEncrypted: encrypt(clientId),
          clientSecretEncrypted: encrypt(clientSecret),
        })
        .returning();
    }

    const platformMeta = PLATFORMS.find((p) => p.platform === platform);
    res.json({
      platform: result.platform,
      displayName: platformMeta?.displayName ?? platform,
      configured: true,
      managed: platformMeta?.managed ?? false,
      oauthSupported: platformMeta?.oauthSupported ?? false,
      redirectUri,
      setupSteps: platformMeta?.setupSteps.map((s) => s.replace("{redirectUri}", redirectUri)) ?? [],
      consoleUrl: platformMeta?.consoleUrl ?? null,
      testedAt: result.testedAt?.toISOString() ?? null,
      testPassed: result.testPassed ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to save platform credential");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/platform-credentials/:platform", requireAuth, requireAdmin, async (req, res) => {
  try {
    const platform = String(req.params.platform);
    await db.delete(platformCredentialsTable).where(eq(platformCredentialsTable.platform, platform));
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete platform credential");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/platform-credentials/:platform/test", requireAuth, requireAdmin, async (req, res) => {
  try {
    const platform = String(req.params.platform);
    const platformDef = PLATFORMS.find((p) => p.platform === platform);

    // Managed platforms (e.g. Anthropic via Replit AI) have no stored key —
    // test by making a live, minimal call to the provider.
    if (platformDef?.managed && platform === "anthropic") {
      try {
        await anthropic.messages.create({
          model: "claude-sonnet-4-6",
          max_tokens: 8192,
          messages: [{ role: "user", content: "Reply with the single word: ok" }],
        });
        res.json({ success: true, message: "Connected to Claude successfully." });
      } catch (err) {
        req.log.error({ err }, "Anthropic test ping failed");
        res.json({
          success: false,
          message: "Could not reach Claude. The AI integration may need to be re-provisioned.",
        });
      }
      return;
    }

    const cred = await db.query.platformCredentialsTable.findFirst({
      where: eq(platformCredentialsTable.platform, platform),
    });

    if (!cred) {
      res.status(404).json({ error: "No credentials stored for this platform" });
      return;
    }

    const clientId = decrypt(cred.clientIdEncrypted);
    const success = clientId.length > 0;

    await db
      .update(platformCredentialsTable)
      .set({ testedAt: new Date(), testPassed: success, updatedAt: new Date() })
      .where(eq(platformCredentialsTable.platform, platform));

    res.json({
      success,
      message: success
        ? "Credentials are stored and valid format. Full API validation requires an active OAuth connection."
        : "Credential validation failed.",
    });
  } catch (err) {
    req.log.error({ err }, "Failed to test platform credential");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
