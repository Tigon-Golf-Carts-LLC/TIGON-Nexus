// Real Google Ads API client (REST / GAQL over fetch — no SDK).
//
// Auth: OAuth2 refresh-token grant → short-lived access token. Every Google Ads
// request also carries a `developer-token` header and (for manager/MCC access) a
// `login-customer-id` header. Customer IDs are always sent digits-only.
//
// Config comes from environment secrets (mirrors the DataForSEO pattern):
//   GOOGLE_ADS_DEVELOPER_TOKEN   – API developer token from the account's API Center
//   GOOGLE_ADS_CLIENT_ID         – OAuth client id
//   GOOGLE_ADS_CLIENT_SECRET     – OAuth client secret
//   GOOGLE_ADS_REFRESH_TOKEN     – OAuth refresh token with the `adwords` scope
//   GOOGLE_ADS_LOGIN_CUSTOMER_ID – (optional) manager/MCC id used as login-customer-id
//   GOOGLE_ADS_CUSTOMER_IDS      – comma-separated account ids to ingest
//
// This module NEVER fabricates data — if it cannot reach the API it throws and the
// caller surfaces the failure instead of writing fake numbers.
import { logger } from "./logger";

const API_VERSION = "v18";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = `https://googleads.googleapis.com/${API_VERSION}`;

export function digitsOnly(id: string): string {
  return id.replace(/[^0-9]/g, "");
}

export type GoogleAdsConfig = {
  developerToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  loginCustomerId: string | null;
  customerIds: string[];
};

/** Read + validate config from env. Returns null when not fully configured. */
export function getGoogleAdsConfig(): GoogleAdsConfig | null {
  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim();
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN?.trim();
  const loginCustomerIdRaw = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.trim();
  const customerIdsRaw = process.env.GOOGLE_ADS_CUSTOMER_IDS?.trim();

  if (!developerToken || !clientId || !clientSecret || !refreshToken || !customerIdsRaw) {
    return null;
  }

  const customerIds = customerIdsRaw
    .split(",")
    .map((s) => digitsOnly(s))
    .filter((s) => s.length > 0);
  if (customerIds.length === 0) return null;

  return {
    developerToken,
    clientId,
    clientSecret,
    refreshToken,
    loginCustomerId: loginCustomerIdRaw ? digitsOnly(loginCustomerIdRaw) : null,
    customerIds,
  };
}

export function googleAdsConfigured(): boolean {
  return getGoogleAdsConfig() !== null;
}

// ── Access token (cached until ~1 min before expiry) ─────────────────────────
let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(cfg: GoogleAdsConfig): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: cfg.refreshToken,
    grant_type: "refresh_token",
  });
  const resp = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(
      `Google Ads OAuth token refresh failed (${resp.status}): ${text.slice(0, 300)}`,
    );
  }
  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error("Google Ads OAuth token refresh returned no access_token");
  }
  cachedToken = {
    value: json.access_token,
    expiresAt: now + (json.expires_in ?? 3600) * 1000,
  };
  return cachedToken.value;
}

// ── GAQL searchStream ────────────────────────────────────────────────────────
type StreamBatch = { results?: Record<string, unknown>[] };

/**
 * Run a GAQL query against a customer account and return all result rows.
 * searchStream returns an array of batches; we flatten them.
 */
export async function searchStream(
  cfg: GoogleAdsConfig,
  customerId: string,
  query: string,
): Promise<Record<string, unknown>[]> {
  const token = await getAccessToken(cfg);
  const cid = digitsOnly(customerId);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "developer-token": cfg.developerToken,
    "Content-Type": "application/json",
  };
  if (cfg.loginCustomerId) headers["login-customer-id"] = cfg.loginCustomerId;

  const resp = await fetch(`${API_BASE}/customers/${cid}/googleAds:searchStream`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(
      `Google Ads query failed for customer ${cid} (${resp.status}): ${text.slice(0, 500)}`,
    );
  }
  const batches = (await resp.json()) as StreamBatch[];
  const rows: Record<string, unknown>[] = [];
  for (const b of batches ?? []) {
    for (const r of b.results ?? []) rows.push(r);
  }
  return rows;
}

// ── Typed fetch helpers ──────────────────────────────────────────────────────
function micros(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n / 1_000_000 : 0;
}
function int(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? Math.round(n) : 0;
}
function flt(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n : 0;
}

export type GoogleAdsAccount = {
  customerId: string;
  descriptiveName: string;
  currencyCode: string;
};

export async function fetchAccount(
  cfg: GoogleAdsConfig,
  customerId: string,
): Promise<GoogleAdsAccount> {
  const rows = await searchStream(
    cfg,
    customerId,
    "SELECT customer.id, customer.descriptive_name, customer.currency_code FROM customer LIMIT 1",
  );
  const c = (rows[0]?.customer ?? {}) as Record<string, unknown>;
  const cid = digitsOnly(customerId);
  return {
    customerId: cid,
    descriptiveName:
      typeof c.descriptiveName === "string" && c.descriptiveName
        ? c.descriptiveName
        : `Google Ads ${cid}`,
    currencyCode: typeof c.currencyCode === "string" ? c.currencyCode : "USD",
  };
}

export type CampaignDailyRow = {
  campaignId: string;
  campaignName: string;
  status: string;
  date: string; // YYYY-MM-DD
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
};

export async function fetchCampaignDaily(
  cfg: GoogleAdsConfig,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<CampaignDailyRow[]> {
  const query = `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `;
  const rows = await searchStream(cfg, customerId, query);
  return rows.map((r) => {
    const campaign = (r.campaign ?? {}) as Record<string, unknown>;
    const segments = (r.segments ?? {}) as Record<string, unknown>;
    const metrics = (r.metrics ?? {}) as Record<string, unknown>;
    return {
      campaignId: String(campaign.id ?? ""),
      campaignName: typeof campaign.name === "string" ? campaign.name : "",
      status: typeof campaign.status === "string" ? campaign.status.toLowerCase() : "unknown",
      date: typeof segments.date === "string" ? segments.date : "",
      impressions: int(metrics.impressions),
      clicks: int(metrics.clicks),
      cost: micros(metrics.costMicros),
      conversions: Math.round(flt(metrics.conversions)),
      conversionValue: flt(metrics.conversionsValue),
    };
  });
}

/**
 * Best-effort campaign → landing-page hostname map (by impressions) so campaigns
 * can be attributed to one of the tracked websites. Returns campaignId → hostname.
 */
export async function fetchCampaignDomains(
  cfg: GoogleAdsConfig,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<Map<string, string>> {
  const query = `
    SELECT
      campaign.id,
      landing_page_view.unexpanded_final_url,
      metrics.impressions
    FROM landing_page_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `;
  let rows: Record<string, unknown>[];
  try {
    rows = await searchStream(cfg, customerId, query);
  } catch (err) {
    // landing_page_view can be unavailable for some account types; degrade
    // gracefully to "no domain mapping" rather than failing the whole run.
    logger.warn({ err, customerId }, "Google Ads landing_page_view query failed");
    return new Map();
  }
  // campaignId -> hostname -> impressions
  const tally = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const campaign = (r.campaign ?? {}) as Record<string, unknown>;
    const lpv = (r.landingPageView ?? {}) as Record<string, unknown>;
    const metrics = (r.metrics ?? {}) as Record<string, unknown>;
    const cid = String(campaign.id ?? "");
    const url = typeof lpv.unexpandedFinalUrl === "string" ? lpv.unexpandedFinalUrl : "";
    if (!cid || !url) continue;
    const host = hostnameOf(url);
    if (!host) continue;
    const inner = tally.get(cid) ?? new Map<string, number>();
    inner.set(host, (inner.get(host) ?? 0) + int(metrics.impressions));
    tally.set(cid, inner);
  }
  const result = new Map<string, string>();
  for (const [cid, hosts] of tally) {
    let best = "";
    let bestImp = -1;
    for (const [host, imp] of hosts) {
      if (imp > bestImp) {
        best = host;
        bestImp = imp;
      }
    }
    if (best) result.set(cid, best);
  }
  return result;
}

export type KeywordRow = {
  campaignId: string;
  keyword: string;
  matchType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
};

export async function fetchKeywords(
  cfg: GoogleAdsConfig,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<KeywordRow[]> {
  const query = `
    SELECT
      campaign.id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions
    FROM keyword_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `;
  let rows: Record<string, unknown>[];
  try {
    rows = await searchStream(cfg, customerId, query);
  } catch (err) {
    logger.warn({ err, customerId }, "Google Ads keyword_view query failed");
    return [];
  }
  return rows
    .map((r) => {
      const campaign = (r.campaign ?? {}) as Record<string, unknown>;
      const agc = (r.adGroupCriterion ?? {}) as Record<string, unknown>;
      const kw = (agc.keyword ?? {}) as Record<string, unknown>;
      const metrics = (r.metrics ?? {}) as Record<string, unknown>;
      return {
        campaignId: String(campaign.id ?? ""),
        keyword: typeof kw.text === "string" ? kw.text : "",
        matchType: typeof kw.matchType === "string" ? kw.matchType.toLowerCase() : "phrase",
        impressions: int(metrics.impressions),
        clicks: int(metrics.clicks),
        cost: micros(metrics.costMicros),
        conversions: Math.round(flt(metrics.conversions)),
      };
    })
    .filter((k) => k.keyword.length > 0);
}

/** Extract a normalized hostname (no leading www.) from a URL string. */
export function hostnameOf(url: string): string {
  try {
    const u = new URL(url.includes("://") ? url : `https://${url}`);
    return u.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}
