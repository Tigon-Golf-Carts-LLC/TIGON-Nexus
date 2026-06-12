import {
  db,
  websitesTable,
  adAccountsTable,
  adCampaignsTable,
  adCampaignDailyTable,
  adKeywordsTable,
  callConversionsTable,
  websiteTopQueriesTable,
  dataSourceSettingsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Deterministic seed for Phase 8.6: Paid Channels & Call Tracking.
 *
 * Seeds Google Ads / Microsoft Ads accounts, per-site campaigns, 90 days of
 * daily campaign performance, paid keyword footprint (overlapping organic top
 * queries so the blended view can flag wasted spend on terms we already rank #1
 * for), and 90 days of CallRail-style tracked phone calls.
 *
 * The campaign/call generators below MUST stay byte-for-byte identical to those
 * in `artifacts/api-server/src/lib/paidChannelsService.ts`. The scripts package
 * cannot import from artifacts, hence the mirrored copies. Re-running is safe —
 * it clears and re-inserts all Phase 8.6 tables.
 */

// ── Deterministic generators (mirror paidChannelsService.ts exactly) ─────────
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

function dayNumber(dateStr: string): number {
  return Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 86400000);
}

type AdPlatform = "google_ads" | "microsoft_ads";
type AdAccountDef = {
  platform: AdPlatform;
  accountName: string;
  externalId: string;
  currency: string;
};

const AD_ACCOUNTS: AdAccountDef[] = [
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

type CampaignType = {
  type: string;
  label: string;
  accountExternalId: string;
  baseSpend: number;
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

type CampaignDef = {
  key: string;
  type: string;
  name: string;
  accountExternalId: string;
  baseSpend: number;
  status: "enabled" | "paused";
};

function campaignDefsForSite(domain: string): CampaignDef[] {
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

type CampaignDaily = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
};

function dowFactor(day: number): number {
  const dow = ((day % 7) + 7 + 4) % 7;
  return dow === 0 || dow === 6 ? 0.72 : 1.0;
}

function campaignDailyForDay(def: CampaignDef, day: number): CampaignDaily {
  if (def.status === "paused") {
    return { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 };
  }
  const rng = mulberry32(hashString(`${def.key}|${day}`));
  const wobble = 0.65 + rng() * 0.7;
  const cost = Math.round(def.baseSpend * dowFactor(day) * wobble * 100) / 100;
  const cpc = 1.2 + rng() * 2.8;
  const clicks = cost > 0 ? Math.max(1, Math.round(cost / cpc)) : 0;
  const ctr = 0.02 + rng() * 0.06;
  const impressions = clicks > 0 ? Math.round(clicks / ctr) : 0;
  const convRate = 0.03 + rng() * 0.08;
  const conversions = Math.round(clicks * convRate);
  const valuePerConv = 220 + rng() * 900;
  const conversionValue = Math.round(conversions * valuePerConv * 100) / 100;
  return { impressions, clicks, cost, conversions, conversionValue };
}

type CallSourceDef = { source: string; weight: number };
const CALL_SOURCES: CallSourceDef[] = [
  { source: "google_ads", weight: 0.34 },
  { source: "microsoft_ads", weight: 0.1 },
  { source: "organic", weight: 0.28 },
  { source: "direct", weight: 0.16 },
  { source: "referral", weight: 0.12 },
];

type GeneratedCall = {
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

function callsForSiteDay(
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
    const converted = durationSec >= 75 && r() > 0.35;
    const value = converted ? Math.round((150 + r() * 1250) * 100) / 100 : null;
    const last4 = 1000 + Math.floor(r() * 9000);
    const callerMasked = `(•••) •••-${last4}`;
    const hour = 8 + Math.floor(r() * 11);
    const minute = Math.floor(r() * 60);
    const occurredAt = new Date((day * 86400000) + (hour * 3600000) + (minute * 60000));
    const recordingUrl = converted
      ? `https://app.callrail.com/calls/${((hashString(`${domain}|rec|${day}|${i}`)) >>> 0).toString(36)}/recording`
      : null;
    calls.push({ source, callerMasked, durationSec, firstTime, value, recordingUrl, occurredAt });
  }
  return calls;
}

// ── Ad keyword footprint (seed-only snapshot) ────────────────────────────────
const NONBRAND_KEYWORDS = [
  "golf cart dealer near me",
  "electric golf cart for sale",
  "street legal golf cart",
  "golf cart financing",
  "used golf carts",
  "lifted golf cart",
  "golf cart accessories",
];

function adKeywordMetrics(domain: string, keyword: string) {
  const r = mulberry32(hashString(`${domain}|adkw|${keyword}`));
  const clicks = 20 + Math.floor(r() * 380);
  const cpc = 1.1 + r() * 3.2;
  const cost = Math.round(clicks * cpc * 100) / 100;
  const ctr = 0.03 + r() * 0.05;
  const impressions = Math.round(clicks / ctr);
  const convRate = 0.02 + r() * 0.07;
  const conversions = Math.round(clicks * convRate);
  const matchType = (["exact", "phrase", "broad"] as const)[Math.floor(r() * 3)];
  return { clicks, cost, impressions, conversions, matchType };
}

const PAID_SITE_COUNT = 10;
const HISTORY_DAYS = 90;

async function main() {
  const websites = await db.select().from(websitesTable);
  if (websites.length === 0) {
    console.error("No websites found — run earlier seeds first.");
    process.exit(1);
  }
  const sites = [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0) || a.id - b.id)
    .slice(0, PAID_SITE_COUNT);

  // Clear Phase 8.6 tables (children first).
  await db.delete(callConversionsTable);
  await db.delete(adKeywordsTable);
  await db.delete(adCampaignDailyTable);
  await db.delete(adCampaignsTable);
  await db.delete(adAccountsTable);

  // Accounts.
  const accountIdByExternal = new Map<string, number>();
  for (const a of AD_ACCOUNTS) {
    const inserted = await db
      .insert(adAccountsTable)
      .values({
        platform: a.platform,
        accountName: a.accountName,
        externalId: a.externalId,
        currency: a.currency,
        enabled: true,
      })
      .returning({ id: adAccountsTable.id });
    accountIdByExternal.set(a.externalId, inserted[0].id);
  }

  const today = dayNumber(new Date().toISOString().slice(0, 10));
  let campaignCount = 0;
  let dailyCount = 0;
  let keywordCount = 0;
  let callCount = 0;

  for (const site of sites) {
    const defs = campaignDefsForSite(site.domain);
    for (const def of defs) {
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
      const campaignId = inserted[0].id;
      campaignCount++;

      const dailyRows: (typeof adCampaignDailyTable.$inferInsert)[] = [];
      for (let d = today - (HISTORY_DAYS - 1); d <= today; d++) {
        const m = campaignDailyForDay(def, d);
        dailyRows.push({
          campaignId,
          date: new Date(d * 86400000),
          impressions: m.impressions,
          clicks: m.clicks,
          cost: m.cost.toFixed(2),
          conversions: m.conversions,
          conversionValue: m.conversionValue.toFixed(2),
        });
      }
      for (let i = 0; i < dailyRows.length; i += 500) {
        await db.insert(adCampaignDailyTable).values(dailyRows.slice(i, i + 500));
      }
      dailyCount += dailyRows.length;
    }

    // Paid keyword footprint: top organic queries (→ overlap) + non-brand.
    const topQueries = await db
      .select()
      .from(websiteTopQueriesTable)
      .where(eq(websiteTopQueriesTable.websiteId, site.id));
    const sortedQueries = [...topQueries]
      .sort((a, b) => (b.clicks ?? 0) - (a.clicks ?? 0))
      .slice(0, 5)
      .map((q) => q.query);
    const rng = mulberry32(hashString(`${site.domain}|nonbrand`));
    const nonBrand = NONBRAND_KEYWORDS.filter(() => rng() > 0.4).slice(0, 4);
    const keywords = [...new Set([...sortedQueries, ...nonBrand])];
    for (const kw of keywords) {
      const m = adKeywordMetrics(site.domain, kw);
      await db
        .insert(adKeywordsTable)
        .values({
          websiteId: site.id,
          keyword: kw,
          matchType: m.matchType,
          impressions: m.impressions,
          clicks: m.clicks,
          cost: m.cost.toFixed(2),
          conversions: m.conversions,
        })
        .onConflictDoNothing();
      keywordCount++;
    }

    // Call conversions history.
    const callRows: (typeof callConversionsTable.$inferInsert)[] = [];
    for (let d = today - (HISTORY_DAYS - 1); d <= today; d++) {
      for (const c of callsForSiteDay(site.domain, site.clicks7d ?? 0, d)) {
        callRows.push({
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
    }
    for (let i = 0; i < callRows.length; i += 500) {
      await db.insert(callConversionsTable).values(callRows.slice(i, i + 500));
    }
    callCount += callRows.length;
  }

  // Default data-source settings for the new connectors.
  const newSources = [
    { source: "google_ads", label: "Google Ads", syncFrequency: "every_6h" as const, quotaUsed: 6200, quotaLimit: 15000 },
    { source: "microsoft_ads", label: "Microsoft Advertising", syncFrequency: "every_12h" as const, quotaUsed: 1300, quotaLimit: 10000 },
    { source: "callrail", label: "CallRail", syncFrequency: "hourly" as const, quotaUsed: 480, quotaLimit: 5000 },
  ];
  for (const s of newSources) {
    await db
      .insert(dataSourceSettingsTable)
      .values({
        source: s.source,
        label: s.label,
        syncFrequency: s.syncFrequency,
        enabled: true,
        quotaUsed: s.quotaUsed,
        quotaLimit: s.quotaLimit,
      })
      .onConflictDoNothing();
  }

  console.log(
    `Phase 8.6 seed complete: ${sites.length} sites, ${campaignCount} campaigns, ` +
      `${dailyCount} daily rows, ${keywordCount} ad keywords, ${callCount} calls.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
