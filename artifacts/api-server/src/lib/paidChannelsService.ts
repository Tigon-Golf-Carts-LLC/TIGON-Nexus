import {
  db,
  websitesTable,
  adAccountsTable,
  adCampaignsTable,
  adCampaignDailyTable,
  adKeywordsTable,
  callConversionsTable,
  websiteTopQueriesTable,
  syncJobsTable,
  type Website,
} from "@workspace/db";
import { and, asc, desc, eq, gte, lt, inArray } from "drizzle-orm";
import { writeAuditLog } from "./auditLog";
import { logger } from "./logger";
import { simulatedDataEnabled } from "./featureFlags";
import {
  getGoogleAdsConfig,
  googleAdsConfigured,
  fetchAccount,
  fetchCampaignDaily,
  fetchCampaignDomains,
  fetchKeywords,
  hostnameOf,
} from "./googleAds";

// ── Deterministic generators (shared shape with scripts/seedPhase86) ─────────
// IMPORTANT: hashString / mulberry32 / dayNumber and every generator below must
// stay byte-identical with scripts/src/seedPhase86.ts so the seed and the live
// ingestion produce the same numbers. Do not "improve" one without the other.
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dayNumber(dateStr: string): number {
  return Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 86400000);
}

// ── Static ad-account model (mirror seed) ────────────────────────────────────
export type AdPlatform = "google_ads" | "microsoft_ads";

export type AdAccountDef = {
  platform: AdPlatform;
  accountName: string;
  externalId: string;
  currency: string;
};

export const AD_ACCOUNTS: AdAccountDef[] = [
  {
    platform: "google_ads",
    accountName: "Tigon Golf Carts — Brand",
    externalId: "gads-481-220-7714",
    currency: "USD",
  },
  {
    platform: "google_ads",
    accountName: "Tigon Golf Carts — Non-Brand",
    externalId: "gads-902-118-5563",
    currency: "USD",
  },
  {
    platform: "google_ads",
    accountName: "Tigon Dealers — Performance",
    externalId: "gads-336-770-1908",
    currency: "USD",
  },
  {
    platform: "microsoft_ads",
    accountName: "Tigon Golf Carts — Microsoft",
    externalId: "mads-77120934",
    currency: "USD",
  },
];

// ── Campaign model ───────────────────────────────────────────────────────────
type CampaignType = {
  type: string;
  label: string;
  accountExternalId: string;
  baseSpend: number; // typical $/day at full weight
  always: boolean;
};

const CAMPAIGN_TYPES: CampaignType[] = [
  {
    type: "brand_search",
    label: "Brand Search",
    accountExternalId: "gads-481-220-7714",
    baseSpend: 22,
    always: true,
  },
  {
    type: "nonbrand_search",
    label: "Non-Brand Search",
    accountExternalId: "gads-902-118-5563",
    baseSpend: 64,
    always: true,
  },
  {
    type: "shopping",
    label: "Shopping",
    accountExternalId: "gads-902-118-5563",
    baseSpend: 48,
    always: false,
  },
  {
    type: "pmax",
    label: "Performance Max",
    accountExternalId: "gads-336-770-1908",
    baseSpend: 41,
    always: false,
  },
  {
    type: "bing_search",
    label: "Microsoft Search",
    accountExternalId: "mads-77120934",
    baseSpend: 16,
    always: false,
  },
];

export type CampaignDef = {
  key: string;
  type: string;
  name: string;
  accountExternalId: string;
  baseSpend: number;
  status: "enabled" | "paused";
};

/** Deterministic campaign set a site runs. Brand + Non-Brand always; rest vary. */
export function campaignDefsForSite(domain: string): CampaignDef[] {
  const rng = mulberry32(hashString(`${domain}|campaigns`));
  const defs: CampaignDef[] = [];
  for (const t of CAMPAIGN_TYPES) {
    const run = t.always || rng() > 0.4;
    const paused = !t.always && rng() < 0.12;
    if (run) {
      defs.push({
        key: `${domain}|${t.type}`,
        type: t.type,
        name: `${domain} — ${t.label}`,
        accountExternalId: t.accountExternalId,
        baseSpend: t.baseSpend,
        status: paused ? "paused" : "enabled",
      });
    }
  }
  return defs;
}

export type CampaignDaily = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
};

function dowFactor(day: number): number {
  // Epoch day 0 (1970-01-01) was Thursday; (day+4)%7 → 0=Sun .. 6=Sat.
  const dow = ((day % 7) + 7 + 4) % 7;
  return dow === 0 || dow === 6 ? 0.72 : 1.0;
}

/** Deterministic per-campaign performance for a single day. */
export function campaignDailyForDay(def: CampaignDef, day: number): CampaignDaily {
  if (def.status === "paused") {
    return { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 };
  }
  const rng = mulberry32(hashString(`${def.key}|${day}`));
  const wobble = 0.65 + rng() * 0.7; // 0.65 .. 1.35
  const cost = Math.round(def.baseSpend * dowFactor(day) * wobble * 100) / 100;
  const cpc = 1.2 + rng() * 2.8; // $1.20 .. $4.00
  const clicks = cost > 0 ? Math.max(1, Math.round(cost / cpc)) : 0;
  const ctr = 0.02 + rng() * 0.06; // 2% .. 8%
  const impressions = clicks > 0 ? Math.round(clicks / ctr) : 0;
  const convRate = 0.03 + rng() * 0.08; // 3% .. 11%
  const conversions = Math.round(clicks * convRate);
  const valuePerConv = 220 + rng() * 900; // golf-cart lead value
  const conversionValue = Math.round(conversions * valuePerConv * 100) / 100;
  return { impressions, clicks, cost, conversions, conversionValue };
}

// ── Call-tracking model ──────────────────────────────────────────────────────
type CallSourceDef = { source: string; weight: number };

const CALL_SOURCES: CallSourceDef[] = [
  { source: "google_ads", weight: 0.34 },
  { source: "microsoft_ads", weight: 0.1 },
  { source: "organic", weight: 0.28 },
  { source: "direct", weight: 0.16 },
  { source: "referral", weight: 0.12 },
];

export type GeneratedCall = {
  source: string;
  callerMasked: string;
  durationSec: number;
  firstTime: boolean;
  value: number | null;
  recordingUrl: string | null;
  occurredAt: Date;
};

function pickSource(r: number): string {
  let acc = 0;
  for (const s of CALL_SOURCES) {
    acc += s.weight;
    if (r <= acc) return s.source;
  }
  return CALL_SOURCES[CALL_SOURCES.length - 1].source;
}

/** Deterministic list of tracked phone calls for a site on a given day. */
export function callsForSiteDay(
  domain: string,
  clicks7d: number,
  day: number,
): GeneratedCall[] {
  const dayRng = mulberry32(hashString(`${domain}|calls|${day}`));
  const base = Math.max(0, Math.round((clicks7d / 7) * 0.012));
  const count = Math.max(0, Math.round(base * (0.5 + dayRng() * 1.3) * dowFactor(day)));
  const calls: GeneratedCall[] = [];
  for (let i = 0; i < count; i++) {
    const r = mulberry32(hashString(`${domain}|call|${day}|${i}`));
    const source = pickSource(r());
    const durationSec = Math.round(20 + r() * 640);
    const firstTime = r() > 0.55;
    // A call "converts" (becomes a qualified lead) when it lasts long enough.
    const converted = durationSec >= 75 && r() > 0.35;
    const value = converted ? Math.round((150 + r() * 1250) * 100) / 100 : null;
    const last4 = 1000 + Math.floor(r() * 9000);
    const callerMasked = `(•••) •••-${last4}`;
    const hour = 8 + Math.floor(r() * 11); // 8am .. 7pm
    const minute = Math.floor(r() * 60);
    const occurredAt = new Date((day * 86400000) + (hour * 3600000) + (minute * 60000));
    // Qualified (converted) calls have a CallRail recording; missed/short calls do not.
    const recordingUrl = converted
      ? `https://app.callrail.com/calls/${((hashString(`${domain}|rec|${day}|${i}`)) >>> 0).toString(36)}/recording`
      : null;
    calls.push({ source, callerMasked, durationSec, firstTime, value, recordingUrl, occurredAt });
  }
  return calls;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
export type PaidPeriod = "7d" | "30d" | "90d" | "all";

function periodDays(period: PaidPeriod): number {
  switch (period) {
    case "7d":
      return 7;
    case "30d":
      return 30;
    case "90d":
      return 90;
    default:
      return 100000;
  }
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

// Number of sites the paid program runs on (mirror seed).
export const PAID_SITE_COUNT = 10;

export async function trackedPaidSites(): Promise<Website[]> {
  return db
    .select()
    .from(websitesTable)
    .orderBy(desc(websitesTable.clicks7d), asc(websitesTable.id))
    .limit(PAID_SITE_COUNT);
}

function num(v: string | number | null | undefined): number {
  if (v == null) return 0;
  return typeof v === "number" ? v : Number(v);
}

function roas(conversionValue: number, cost: number): number {
  return cost > 0 ? Math.round((conversionValue / cost) * 100) / 100 : 0;
}

// ── Portfolio read aggregation ───────────────────────────────────────────────
export type PaidTotals = {
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
  cpa: number;
  calls: number;
};

export type AdAccountSummary = {
  accountId: number;
  platform: string;
  accountName: string;
  externalId: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
  campaigns: number;
};

export type AdCampaignSummary = {
  campaignId: number;
  name: string;
  platform: string;
  accountName: string;
  websiteId: number | null;
  domain: string | null;
  status: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
};

export type PaidPortfolioResponse = {
  period: PaidPeriod;
  totals: PaidTotals;
  byAccount: AdAccountSummary[];
  topCampaigns: AdCampaignSummary[];
  trend: { date: string; cost: number; conversions: number }[];
};

type DailyJoinRow = {
  campaignId: number;
  campaignName: string;
  status: string;
  websiteId: number | null;
  accountId: number;
  platform: string;
  accountName: string;
  externalId: string;
  date: Date;
  impressions: number;
  clicks: number;
  cost: string;
  conversions: number;
  conversionValue: string;
};

async function loadDailyRows(
  sinceDay: number,
  websiteId?: number,
): Promise<DailyJoinRow[]> {
  const conds = [gte(adCampaignDailyTable.date, new Date(sinceDay * 86400000))];
  if (websiteId != null) conds.push(eq(adCampaignsTable.websiteId, websiteId));
  const rows = await db
    .select({
      campaignId: adCampaignsTable.id,
      campaignName: adCampaignsTable.name,
      status: adCampaignsTable.status,
      websiteId: adCampaignsTable.websiteId,
      accountId: adAccountsTable.id,
      platform: adAccountsTable.platform,
      accountName: adAccountsTable.accountName,
      externalId: adAccountsTable.externalId,
      date: adCampaignDailyTable.date,
      impressions: adCampaignDailyTable.impressions,
      clicks: adCampaignDailyTable.clicks,
      cost: adCampaignDailyTable.cost,
      conversions: adCampaignDailyTable.conversions,
      conversionValue: adCampaignDailyTable.conversionValue,
    })
    .from(adCampaignDailyTable)
    .innerJoin(adCampaignsTable, eq(adCampaignDailyTable.campaignId, adCampaignsTable.id))
    .innerJoin(adAccountsTable, eq(adCampaignsTable.accountId, adAccountsTable.id))
    .where(and(...conds));
  return rows as DailyJoinRow[];
}

export async function getPaidPerformance(opts: {
  period: PaidPeriod;
}): Promise<PaidPortfolioResponse> {
  const period = opts.period;
  const today = dayNumber(todayStr());
  const sinceDay = period === "all" ? 0 : today - (periodDays(period) - 1);
  const rows = await loadDailyRows(sinceDay);

  const totals: PaidTotals = {
    cost: 0,
    clicks: 0,
    impressions: 0,
    conversions: 0,
    conversionValue: 0,
    roas: 0,
    cpa: 0,
    calls: 0,
  };
  const accMap = new Map<number, AdAccountSummary>();
  const accCampaignIds = new Map<number, Set<number>>();
  const campMap = new Map<number, AdCampaignSummary>();
  const trendMap = new Map<string, { cost: number; conversions: number }>();

  for (const r of rows) {
    const cost = num(r.cost);
    const cv = num(r.conversionValue);
    totals.cost += cost;
    totals.clicks += r.clicks;
    totals.impressions += r.impressions;
    totals.conversions += r.conversions;
    totals.conversionValue += cv;

    const accCamps = accCampaignIds.get(r.accountId) ?? new Set<number>();
    accCamps.add(r.campaignId);
    accCampaignIds.set(r.accountId, accCamps);

    let acc = accMap.get(r.accountId);
    if (!acc) {
      acc = {
        accountId: r.accountId,
        platform: r.platform,
        accountName: r.accountName,
        externalId: r.externalId,
        cost: 0,
        clicks: 0,
        impressions: 0,
        conversions: 0,
        conversionValue: 0,
        roas: 0,
        campaigns: 0,
      };
      accMap.set(r.accountId, acc);
    }
    acc.cost += cost;
    acc.clicks += r.clicks;
    acc.impressions += r.impressions;
    acc.conversions += r.conversions;
    acc.conversionValue += cv;

    let camp = campMap.get(r.campaignId);
    if (!camp) {
      camp = {
        campaignId: r.campaignId,
        name: r.campaignName,
        platform: r.platform,
        accountName: r.accountName,
        websiteId: r.websiteId,
        domain: null,
        status: r.status,
        cost: 0,
        clicks: 0,
        impressions: 0,
        conversions: 0,
        conversionValue: 0,
        roas: 0,
      };
      campMap.set(r.campaignId, camp);
    }
    camp.cost += cost;
    camp.clicks += r.clicks;
    camp.impressions += r.impressions;
    camp.conversions += r.conversions;
    camp.conversionValue += cv;

    const dateStr = r.date.toISOString().slice(0, 10);
    const t = trendMap.get(dateStr) ?? { cost: 0, conversions: 0 };
    t.cost += cost;
    t.conversions += r.conversions;
    trendMap.set(dateStr, t);
  }

  // Call totals for the same window across tracked sites.
  const callSince = new Date(sinceDay * 86400000);
  const callRows = await db
    .select({ id: callConversionsTable.id })
    .from(callConversionsTable)
    .where(gte(callConversionsTable.occurredAt, callSince));
  totals.calls = callRows.length;

  totals.cost = Math.round(totals.cost * 100) / 100;
  totals.conversionValue = Math.round(totals.conversionValue * 100) / 100;
  totals.roas = roas(totals.conversionValue, totals.cost);
  totals.cpa =
    totals.conversions > 0
      ? Math.round((totals.cost / totals.conversions) * 100) / 100
      : 0;

  // Finalize campaign ROAS.
  for (const camp of campMap.values()) {
    camp.cost = Math.round(camp.cost * 100) / 100;
    camp.conversionValue = Math.round(camp.conversionValue * 100) / 100;
    camp.roas = roas(camp.conversionValue, camp.cost);
  }
  const byAccount = [...accMap.values()]
    .map((a) => ({
      ...a,
      campaigns: accCampaignIds.get(a.accountId)?.size ?? 0,
      cost: Math.round(a.cost * 100) / 100,
      conversionValue: Math.round(a.conversionValue * 100) / 100,
      roas: roas(a.conversionValue, a.cost),
    }))
    .sort((a, b) => b.cost - a.cost);

  // Attach domains to top campaigns.
  const topCampaigns = [...campMap.values()].sort((a, b) => b.cost - a.cost).slice(0, 12);
  const wsIds = [
    ...new Set(topCampaigns.map((c) => c.websiteId).filter((x): x is number => x != null)),
  ];
  if (wsIds.length) {
    const sites = await db
      .select({ id: websitesTable.id, domain: websitesTable.domain })
      .from(websitesTable)
      .where(inArray(websitesTable.id, wsIds));
    const domainById = new Map(sites.map((s) => [s.id, s.domain]));
    for (const c of topCampaigns) {
      if (c.websiteId != null) c.domain = domainById.get(c.websiteId) ?? null;
    }
  }

  const trend = [...trendMap.entries()]
    .map(([date, v]) => ({
      date,
      cost: Math.round(v.cost * 100) / 100,
      conversions: v.conversions,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return { period, totals, byAccount, topCampaigns, trend };
}

// ── Per-site blended paid + organic ──────────────────────────────────────────
export type BlendedKeyword = {
  keyword: string;
  matchType: string;
  paidCost: number;
  paidClicks: number;
  paidConversions: number;
  organicPosition: number | null;
  organicClicks: number;
  wastedSpend: boolean;
};

export type WebsitePaidResponse = {
  websiteId: number;
  domain: string;
  connected: boolean;
  period: PaidPeriod;
  totals: PaidTotals;
  campaigns: AdCampaignSummary[];
  blendedKeywords: BlendedKeyword[];
  wastedSpendTotal: number;
  trend: { date: string; cost: number; conversions: number }[];
};

export async function getWebsitePaidPerformance(
  websiteId: number,
  period: PaidPeriod,
): Promise<WebsitePaidResponse | null> {
  const website = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, websiteId),
  });
  if (!website) return null;

  const today = dayNumber(todayStr());
  const sinceDay = period === "all" ? 0 : today - (periodDays(period) - 1);
  const rows = await loadDailyRows(sinceDay, websiteId);

  const totals: PaidTotals = {
    cost: 0,
    clicks: 0,
    impressions: 0,
    conversions: 0,
    conversionValue: 0,
    roas: 0,
    cpa: 0,
    calls: 0,
  };
  const campMap = new Map<number, AdCampaignSummary>();
  const trendMap = new Map<string, { cost: number; conversions: number }>();

  for (const r of rows) {
    const cost = num(r.cost);
    const cv = num(r.conversionValue);
    totals.cost += cost;
    totals.clicks += r.clicks;
    totals.impressions += r.impressions;
    totals.conversions += r.conversions;
    totals.conversionValue += cv;

    let camp = campMap.get(r.campaignId);
    if (!camp) {
      camp = {
        campaignId: r.campaignId,
        name: r.campaignName,
        platform: r.platform,
        accountName: r.accountName,
        websiteId: r.websiteId,
        domain: website.domain,
        status: r.status,
        cost: 0,
        clicks: 0,
        impressions: 0,
        conversions: 0,
        conversionValue: 0,
        roas: 0,
      };
      campMap.set(r.campaignId, camp);
    }
    camp.cost += cost;
    camp.clicks += r.clicks;
    camp.impressions += r.impressions;
    camp.conversions += r.conversions;
    camp.conversionValue += cv;

    const dateStr = r.date.toISOString().slice(0, 10);
    const t = trendMap.get(dateStr) ?? { cost: 0, conversions: 0 };
    t.cost += cost;
    t.conversions += r.conversions;
    trendMap.set(dateStr, t);
  }

  totals.cost = Math.round(totals.cost * 100) / 100;
  totals.conversionValue = Math.round(totals.conversionValue * 100) / 100;
  totals.roas = roas(totals.conversionValue, totals.cost);
  totals.cpa =
    totals.conversions > 0
      ? Math.round((totals.cost / totals.conversions) * 100) / 100
      : 0;

  const campaigns = [...campMap.values()]
    .map((c) => ({
      ...c,
      cost: Math.round(c.cost * 100) / 100,
      conversionValue: Math.round(c.conversionValue * 100) / 100,
      roas: roas(c.conversionValue, c.cost),
    }))
    .sort((a, b) => b.cost - a.cost);

  // Blended footprint: paid keywords joined to organic top-query positions.
  const adKws = await db
    .select()
    .from(adKeywordsTable)
    .where(eq(adKeywordsTable.websiteId, websiteId));
  const organic = await db
    .select()
    .from(websiteTopQueriesTable)
    .where(eq(websiteTopQueriesTable.websiteId, websiteId));
  const organicByQuery = new Map<string, { position: number; clicks: number }>();
  for (const q of organic) {
    organicByQuery.set(q.query.toLowerCase(), {
      position: num(q.position),
      clicks: q.clicks,
    });
  }

  let wastedSpendTotal = 0;
  const blendedKeywords: BlendedKeyword[] = adKws
    .map((k) => {
      const org = organicByQuery.get(k.keyword.toLowerCase());
      const paidCost = Math.round(num(k.cost) * 100) / 100;
      // We already own the #1 organic result — paid clicks here largely cannibalize free traffic.
      const wastedSpend =
        org != null && org.position > 0 && org.position <= 1.5 && paidCost > 0;
      if (wastedSpend) wastedSpendTotal += paidCost;
      return {
        keyword: k.keyword,
        matchType: k.matchType,
        paidCost,
        paidClicks: k.clicks,
        paidConversions: k.conversions,
        organicPosition: org ? Math.round(org.position * 10) / 10 : null,
        organicClicks: org ? org.clicks : 0,
        wastedSpend,
      };
    })
    .sort((a, b) => Number(b.wastedSpend) - Number(a.wastedSpend) || b.paidCost - a.paidCost);

  // Calls in window for this site → fold into totals.calls.
  const callSince = new Date(sinceDay * 86400000);
  const calls = await db
    .select({ id: callConversionsTable.id })
    .from(callConversionsTable)
    .where(
      and(
        eq(callConversionsTable.websiteId, websiteId),
        gte(callConversionsTable.occurredAt, callSince),
      ),
    );
  totals.calls = calls.length;

  const trend = [...trendMap.entries()]
    .map(([date, v]) => ({
      date,
      cost: Math.round(v.cost * 100) / 100,
      conversions: v.conversions,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    websiteId,
    domain: website.domain,
    connected: campaigns.length > 0,
    period,
    totals,
    campaigns,
    blendedKeywords,
    wastedSpendTotal: Math.round(wastedSpendTotal * 100) / 100,
    trend,
  };
}

// ── Call conversions read aggregation ────────────────────────────────────────
export type CallConversionEntry = {
  id: number;
  websiteId: number;
  domain: string | null;
  source: string;
  callerMasked: string;
  durationSec: number;
  firstTime: boolean;
  value: number | null;
  recordingUrl: string | null;
  occurredAt: string;
};

export type CallConversionsReport = {
  period: PaidPeriod;
  websiteId: number | null;
  totals: {
    calls: number;
    qualified: number;
    firstTimeCallers: number;
    totalValue: number;
    avgDurationSec: number;
  };
  bySource: { source: string; calls: number; qualified: number; value: number }[];
  trend: { date: string; calls: number }[];
  recent: CallConversionEntry[];
};

export async function getCallConversions(opts: {
  period: PaidPeriod;
  websiteId?: number;
}): Promise<CallConversionsReport> {
  const period = opts.period;
  const today = dayNumber(todayStr());
  const sinceDay = period === "all" ? 0 : today - (periodDays(period) - 1);
  const since = new Date(sinceDay * 86400000);

  const conds = [gte(callConversionsTable.occurredAt, since)];
  if (opts.websiteId != null) conds.push(eq(callConversionsTable.websiteId, opts.websiteId));
  const rows = await db
    .select()
    .from(callConversionsTable)
    .where(and(...conds))
    .orderBy(desc(callConversionsTable.occurredAt));

  const wsIds = [...new Set(rows.map((r) => r.websiteId))];
  const domainById = new Map<number, string>();
  if (wsIds.length) {
    const sites = await db
      .select({ id: websitesTable.id, domain: websitesTable.domain })
      .from(websitesTable)
      .where(inArray(websitesTable.id, wsIds));
    for (const s of sites) domainById.set(s.id, s.domain);
  }

  let totalValue = 0;
  let totalDuration = 0;
  let qualified = 0;
  let firstTimeCallers = 0;
  const bySourceMap = new Map<
    string,
    { calls: number; qualified: number; value: number }
  >();
  const trendMap = new Map<string, number>();

  for (const r of rows) {
    const v = num(r.value);
    totalValue += v;
    totalDuration += r.durationSec;
    const isQualified = r.value != null;
    if (isQualified) qualified += 1;
    if (r.firstTime) firstTimeCallers += 1;
    const s = bySourceMap.get(r.source) ?? { calls: 0, qualified: 0, value: 0 };
    s.calls += 1;
    if (isQualified) s.qualified += 1;
    s.value += v;
    bySourceMap.set(r.source, s);
    const dateStr = r.occurredAt.toISOString().slice(0, 10);
    trendMap.set(dateStr, (trendMap.get(dateStr) ?? 0) + 1);
  }

  const bySource = [...bySourceMap.entries()]
    .map(([source, v]) => ({
      source,
      calls: v.calls,
      qualified: v.qualified,
      value: Math.round(v.value * 100) / 100,
    }))
    .sort((a, b) => b.calls - a.calls);

  const trend = [...trendMap.entries()]
    .map(([date, calls]) => ({ date, calls }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const recent: CallConversionEntry[] = rows.slice(0, 25).map((r) => ({
    id: r.id,
    websiteId: r.websiteId,
    domain: domainById.get(r.websiteId) ?? null,
    source: r.source,
    callerMasked: r.callerMasked,
    durationSec: r.durationSec,
    firstTime: r.firstTime,
    value: r.value != null ? num(r.value) : null,
    recordingUrl: r.recordingUrl ?? null,
    occurredAt: r.occurredAt.toISOString(),
  }));

  return {
    period,
    websiteId: opts.websiteId ?? null,
    totals: {
      calls: rows.length,
      qualified,
      firstTimeCallers,
      totalValue: Math.round(totalValue * 100) / 100,
      avgDurationSec: rows.length ? Math.round(totalDuration / rows.length) : 0,
    },
    bySource,
    trend,
    recent,
  };
}

// ── Ingestion run (manual / scheduled) ───────────────────────────────────────
export type PaidRunResult = { sitesIngested: number; message: string };

export type PaidIngestionOpts = {
  actorUserId?: number | null;
  actorEmail?: string | null;
  triggeredBy?: string;
};

/** True when any real paid-channel source (currently Google Ads) is configured. */
export function paidChannelsSourceConfigured(): boolean {
  return googleAdsConfigured();
}

/**
 * Dispatch ingestion to the real Google Ads integration when it is configured,
 * otherwise fall back to the seeded/simulated generator (only when that demo
 * flag is on). Never fabricates data when a real source is connected.
 */
export async function runPaidIngestion(opts?: PaidIngestionOpts): Promise<PaidRunResult> {
  if (googleAdsConfigured()) {
    return runGoogleAdsIngestion(opts);
  }
  if (simulatedDataEnabled()) {
    return runSimulatedPaidIngestion(opts);
  }
  return {
    sitesIngested: 0,
    message: "No paid-channel source is configured (connect Google Ads to ingest real data).",
  };
}

// Days of history pulled from Google Ads on each run.
const GOOGLE_ADS_LOOKBACK_DAYS = 90;

function num2(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * Pull real campaign performance + keyword footprint from the Google Ads API and
 * upsert it into the ad_* tables. Campaigns are attributed to a tracked website
 * by matching their landing-page hostname to websites.domain. Keywords are only
 * stored for campaigns mapped to a known website (ad_keywords.website_id is NOT
 * NULL). Calls are NOT synthesized here — call tracking is a separate source.
 */
async function runGoogleAdsIngestion(opts?: PaidIngestionOpts): Promise<PaidRunResult> {
  const cfg = getGoogleAdsConfig();
  if (!cfg) throw new Error("Google Ads is not configured");

  const today = dayNumber(todayStr());
  const startDay = today - (GOOGLE_ADS_LOOKBACK_DAYS - 1);
  const startDate = new Date(startDay * 86400000).toISOString().slice(0, 10);
  const endDate = todayStr();

  // Domain → websiteId lookup across the whole portfolio.
  const sites = await db
    .select({ id: websitesTable.id, domain: websitesTable.domain })
    .from(websitesTable);
  const websiteIdByDomain = new Map<string, number>();
  for (const s of sites) {
    const host = hostnameOf(s.domain);
    if (host) websiteIdByDomain.set(host, s.id);
  }

  const touchedWebsites = new Set<number>();
  let accountsIngested = 0;
  let campaignsIngested = 0;
  let dailyRowsIngested = 0;
  let keywordsIngested = 0;

  for (const customerId of cfg.customerIds) {
    const account = await fetchAccount(cfg, customerId);
    const accRows = await db
      .insert(adAccountsTable)
      .values({
        platform: "google_ads",
        accountName: account.descriptiveName,
        externalId: account.customerId,
        currency: account.currencyCode,
      })
      .onConflictDoUpdate({
        target: adAccountsTable.externalId,
        set: { accountName: account.descriptiveName, currency: account.currencyCode },
      })
      .returning({ id: adAccountsTable.id });
    const accountId = accRows[0]?.id;
    if (accountId == null) continue;
    accountsIngested++;

    const dailyRows = await fetchCampaignDaily(cfg, customerId, startDate, endDate);
    const domains = await fetchCampaignDomains(cfg, customerId, startDate, endDate);

    // Build per-campaign metadata (name/status/website) from the daily rows.
    type CampaignMeta = { name: string; status: string; websiteId: number | null };
    const campaignMeta = new Map<string, CampaignMeta>();
    for (const r of dailyRows) {
      if (!r.campaignId || campaignMeta.has(r.campaignId)) continue;
      const host = domains.get(r.campaignId);
      const websiteId = host ? websiteIdByDomain.get(host) ?? null : null;
      campaignMeta.set(r.campaignId, {
        name: r.campaignName || `Campaign ${r.campaignId}`,
        status: r.status,
        websiteId,
      });
    }

    // Upsert campaigns (identity = accountId + name) → map Google id → our id.
    const ourIdByGoogle = new Map<string, number>();
    for (const [gid, meta] of campaignMeta) {
      if (meta.websiteId != null) touchedWebsites.add(meta.websiteId);
      const existing = await db
        .select({ id: adCampaignsTable.id })
        .from(adCampaignsTable)
        .where(
          and(eq(adCampaignsTable.accountId, accountId), eq(adCampaignsTable.name, meta.name)),
        )
        .limit(1);
      let ourId = existing[0]?.id;
      if (ourId == null) {
        const ins = await db
          .insert(adCampaignsTable)
          .values({
            accountId,
            websiteId: meta.websiteId,
            name: meta.name,
            status: meta.status,
          })
          .returning({ id: adCampaignsTable.id });
        ourId = ins[0]?.id;
      } else {
        await db
          .update(adCampaignsTable)
          .set({ websiteId: meta.websiteId, status: meta.status })
          .where(eq(adCampaignsTable.id, ourId));
      }
      if (ourId != null) {
        ourIdByGoogle.set(gid, ourId);
        campaignsIngested++;
      }
    }

    // Upsert daily performance (idempotent on campaign + date).
    for (const r of dailyRows) {
      const ourId = ourIdByGoogle.get(r.campaignId);
      if (ourId == null || !r.date) continue;
      await db
        .insert(adCampaignDailyTable)
        .values({
          campaignId: ourId,
          date: new Date(`${r.date}T00:00:00Z`),
          impressions: r.impressions,
          clicks: r.clicks,
          cost: num2(r.cost),
          conversions: r.conversions,
          conversionValue: num2(r.conversionValue),
        })
        .onConflictDoUpdate({
          target: [adCampaignDailyTable.campaignId, adCampaignDailyTable.date],
          set: {
            impressions: r.impressions,
            clicks: r.clicks,
            cost: num2(r.cost),
            conversions: r.conversions,
            conversionValue: num2(r.conversionValue),
          },
        });
      dailyRowsIngested++;
    }

    // Keyword footprint — aggregate over the window per (website, keyword). Only
    // campaigns mapped to a known website contribute (schema requires websiteId).
    const kws = await fetchKeywords(cfg, customerId, startDate, endDate);
    type KwAgg = {
      websiteId: number;
      keyword: string;
      matchType: string;
      impressions: number;
      clicks: number;
      cost: number;
      conversions: number;
    };
    const kwAgg = new Map<string, KwAgg>();
    for (const kw of kws) {
      const meta = campaignMeta.get(kw.campaignId);
      if (!meta || meta.websiteId == null) continue;
      const key = `${meta.websiteId}|${kw.keyword.toLowerCase()}`;
      const cur =
        kwAgg.get(key) ??
        {
          websiteId: meta.websiteId,
          keyword: kw.keyword,
          matchType: kw.matchType,
          impressions: 0,
          clicks: 0,
          cost: 0,
          conversions: 0,
        };
      cur.impressions += kw.impressions;
      cur.clicks += kw.clicks;
      cur.cost += kw.cost;
      cur.conversions += kw.conversions;
      kwAgg.set(key, cur);
    }
    for (const k of kwAgg.values()) {
      await db
        .insert(adKeywordsTable)
        .values({
          websiteId: k.websiteId,
          keyword: k.keyword,
          matchType: k.matchType,
          impressions: k.impressions,
          clicks: k.clicks,
          cost: num2(k.cost),
          conversions: k.conversions,
        })
        .onConflictDoUpdate({
          target: [adKeywordsTable.websiteId, adKeywordsTable.keyword],
          set: {
            matchType: k.matchType,
            impressions: k.impressions,
            clicks: k.clicks,
            cost: num2(k.cost),
            conversions: k.conversions,
          },
        });
      keywordsIngested++;
    }
  }

  const message =
    `Ingested Google Ads data: ${accountsIngested} account(s), ${campaignsIngested} campaign(s), ` +
    `${dailyRowsIngested} daily row(s), ${keywordsIngested} keyword(s) across ${touchedWebsites.size} site(s).`;
  await db.insert(syncJobsTable).values({
    source: "paid_channels",
    status: "completed",
    progress: 100,
    propertiesSynced: touchedWebsites.size,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "paid_channels.run_ingestion",
    entityType: "paid_channels",
    entityId: null,
    summary: message,
    metadata: {
      source: "google_ads",
      accountsIngested,
      campaignsIngested,
      dailyRowsIngested,
      keywordsIngested,
      sites: touchedWebsites.size,
      triggeredBy: opts?.triggeredBy ?? "manual",
    },
  });
  logger.info(
    { accountsIngested, campaignsIngested, dailyRowsIngested, keywordsIngested },
    "Google Ads ingestion complete",
  );

  return { sitesIngested: touchedWebsites.size, message };
}

/**
 * Append today's per-campaign performance rows and today's tracked phone calls
 * for every paid site. History is primed by the seed; this run keeps the latest
 * day fresh using the same deterministic generators.
 */
async function runSimulatedPaidIngestion(opts?: PaidIngestionOpts): Promise<PaidRunResult> {
  const sites = await trackedPaidSites();
  const date = todayStr();
  const day = dayNumber(date);
  const dayStart = new Date(day * 86400000);
  const dayEnd = new Date((day + 1) * 86400000);

  // Account id lookup by external id.
  const accounts = await db.select().from(adAccountsTable);
  const accountIdByExternal = new Map(accounts.map((a) => [a.externalId, a.id]));

  let sitesIngested = 0;
  for (const site of sites) {
    const defs = campaignDefsForSite(site.domain);
    // Existing campaign rows for this site, keyed by name.
    const campaignRows = await db
      .select()
      .from(adCampaignsTable)
      .where(eq(adCampaignsTable.websiteId, site.id));
    const campaignIdByName = new Map(campaignRows.map((c) => [c.name, c.id]));

    for (const def of defs) {
      let campaignId = campaignIdByName.get(def.name);
      if (campaignId == null) {
        const accountId = accountIdByExternal.get(def.accountExternalId);
        if (accountId == null) continue;
        const inserted = await db
          .insert(adCampaignsTable)
          .values({
            accountId,
            websiteId: site.id,
            name: def.name,
            status: def.status,
          })
          .returning({ id: adCampaignsTable.id });
        campaignId = inserted[0]?.id;
        if (campaignId == null) continue;
      }
      const m = campaignDailyForDay(def, day);
      await db
        .insert(adCampaignDailyTable)
        .values({
          campaignId,
          date: dayStart,
          impressions: m.impressions,
          clicks: m.clicks,
          cost: m.cost.toFixed(2),
          conversions: m.conversions,
          conversionValue: m.conversionValue.toFixed(2),
        })
        .onConflictDoNothing();
    }

    // Refresh today's calls (delete + reinsert so re-runs stay idempotent).
    await db
      .delete(callConversionsTable)
      .where(
        and(
          eq(callConversionsTable.websiteId, site.id),
          gte(callConversionsTable.occurredAt, dayStart),
          lt(callConversionsTable.occurredAt, dayEnd),
        ),
      );
    const calls = callsForSiteDay(site.domain, site.clicks7d, day);
    for (const c of calls) {
      await db.insert(callConversionsTable).values({
        websiteId: site.id,
        source: c.source,
        callerMasked: c.callerMasked,
        durationSec: c.durationSec,
        firstTime: c.firstTime,
        value: c.value != null ? c.value.toFixed(2) : null,
        recordingUrl: c.recordingUrl,
        occurredAt: c.occurredAt,
      });
    }
    sitesIngested++;
  }

  const message = `Ingested paid-channel performance & calls across ${sitesIngested} site(s).`;
  await db.insert(syncJobsTable).values({
    source: "paid_channels",
    status: "completed",
    progress: 100,
    propertiesSynced: sitesIngested,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "paid_channels.run_ingestion",
    entityType: "paid_channels",
    entityId: null,
    summary: message,
    metadata: { sitesIngested, triggeredBy: opts?.triggeredBy ?? "manual" },
  });
  logger.info({ sitesIngested }, "Paid channels ingestion complete");

  return { sitesIngested, message };
}
