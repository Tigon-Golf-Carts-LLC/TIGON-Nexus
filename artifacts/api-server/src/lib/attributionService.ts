import {
  db,
  postAttributionTable,
  socialPostsTable,
  socialPostTargetsTable,
  type SocialPost,
} from "@workspace/db";
import { and, eq, gte, inArray } from "drizzle-orm";
import { getUtmSettings, slugify, type UtmSettings } from "./utm";

/**
 * Deterministic UTM attribution (Phase 8.5). Generates seeded GA4-style
 * sessions/conversions/revenue per published post-target per day, keyed by
 * (postId, platform, day) so re-runs are byte-stable.
 *
 * The generators below MUST stay byte-for-byte identical to those in
 * `scripts/src/seedPhase85.ts`.
 */

// ── Deterministic generators (mirror seedPhase85.ts exactly) ─────────────────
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

function dayNumberFromDate(d: Date): number {
  return Math.floor(d.getTime() / 86400000);
}

export const ATTRIBUTION_MAX_DAYS = 90;

type PlatformProfile = {
  sessionWeight: number;
  convRate: number;
  aov: number;
};

// LinkedIn intentionally converts ~3-4x X to make the cross-platform AI
// insight ("LinkedIn drives Nx the conversion of X") emerge from real numbers.
const PLATFORM_PROFILES: Record<string, PlatformProfile> = {
  meta: { sessionWeight: 1.0, convRate: 0.025, aov: 4200 },
  x: { sessionWeight: 0.7, convRate: 0.012, aov: 3800 },
  linkedin: { sessionWeight: 0.5, convRate: 0.045, aov: 6500 },
  youtube: { sessionWeight: 0.8, convRate: 0.02, aov: 5000 },
};
const DEFAULT_PROFILE: PlatformProfile = {
  sessionWeight: 0.6,
  convRate: 0.02,
  aov: 4000,
};

function profileFor(platform: string): PlatformProfile {
  return PLATFORM_PROFILES[platform] ?? DEFAULT_PROFILE;
}

export type DayAttribution = {
  sessions: number;
  conversions: number;
  revenue: number;
};

/**
 * Sessions/conversions/revenue attributed to one post-target on one day.
 * `dayIndex` is days since the post was published (0 = publish day) and drives
 * the spike-then-decay profile typical of social traffic.
 */
export function attributionForDay(
  postId: number,
  platform: string,
  day: number,
  dayIndex: number,
): DayAttribution {
  if (dayIndex < 0) return { sessions: 0, conversions: 0, revenue: 0 };
  const profile = profileFor(platform);
  const magnitude = 40 + (hashString(`mag:${postId}`) % 80); // 40..119
  const peak = magnitude * profile.sessionWeight;
  const decay = Math.exp(-dayIndex / 10);

  const rng = mulberry32(hashString(`attr:${postId}:${platform}:${day}`));
  const sessions = Math.max(0, Math.round(peak * decay * (0.6 + rng() * 0.8)));
  const conversions = Math.max(
    0,
    Math.floor(sessions * profile.convRate * (0.7 + rng() * 0.6)),
  );
  const revenue = +(conversions * profile.aov * (0.85 + rng() * 0.3)).toFixed(2);
  return { sessions, conversions, revenue };
}

function campaignForPost(
  post: Pick<SocialPost, "utmCampaign">,
  settings: UtmSettings,
): string {
  return slugify(post.utmCampaign?.trim() || settings.defaultCampaign);
}

// ── Regeneration ─────────────────────────────────────────────────────────────

/**
 * Regenerate attribution rows for one published post (deletes + reinserts),
 * spanning from its publish day to today (capped at ATTRIBUTION_MAX_DAYS).
 * No-op for posts that are not published.
 */
export async function regenerateAttributionForPost(postId: number): Promise<number> {
  const post = await db.query.socialPostsTable.findFirst({
    where: eq(socialPostsTable.id, postId),
  });
  if (!post || post.status !== "published" || !post.publishedAt || post.utmEnabled === false) {
    await db.delete(postAttributionTable).where(eq(postAttributionTable.postId, postId));
    return 0;
  }

  const settings = await getUtmSettings();
  const campaign = campaignForPost(post, settings);
  const targets = await db
    .select()
    .from(socialPostTargetsTable)
    .where(eq(socialPostTargetsTable.postId, postId));

  const publishDay = dayNumberFromDate(post.publishedAt);
  const today = dayNumberFromDate(new Date());
  const startDay = Math.max(publishDay, today - (ATTRIBUTION_MAX_DAYS - 1));

  const rows: (typeof postAttributionTable.$inferInsert)[] = [];
  for (const t of targets) {
    for (let day = startDay; day <= today; day++) {
      const dayIndex = day - publishDay;
      const a = attributionForDay(post.id, t.platform, day, dayIndex);
      if (a.sessions === 0 && a.conversions === 0) continue;
      rows.push({
        postId: post.id,
        targetId: t.id,
        platform: t.platform,
        campaign,
        date: new Date(day * 86400000),
        sessions: a.sessions,
        conversions: a.conversions,
        revenue: a.revenue.toFixed(2),
      });
    }
  }

  await db.delete(postAttributionTable).where(eq(postAttributionTable.postId, postId));
  if (rows.length > 0) {
    await db.insert(postAttributionTable).values(rows);
  }
  return rows.length;
}

/** Regenerate attribution for every published post. Returns rows written. */
export async function regenerateAllAttribution(): Promise<number> {
  const published = await db
    .select({ id: socialPostsTable.id })
    .from(socialPostsTable)
    .where(eq(socialPostsTable.status, "published"));
  let total = 0;
  for (const p of published) {
    total += await regenerateAttributionForPost(p.id);
  }
  return total;
}

// ── Reporting ────────────────────────────────────────────────────────────────

export type AttributionPeriod = "7d" | "30d" | "90d" | "all";

function cutoffForPeriod(period: AttributionPeriod): Date | null {
  if (period === "all") return null;
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
  const today = dayNumberFromDate(new Date());
  return new Date((today - (days - 1)) * 86400000);
}

function rate(n: number, d: number): number {
  return d > 0 ? +((n / d) * 100).toFixed(2) : 0;
}

export interface AttributionRow {
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
}

export interface PostAttributionEntry extends AttributionRow {
  postId: number;
  title: string;
  status: string;
  websiteId: number | null;
  campaign: string;
  platforms: string[];
}

export interface PlatformAttributionEntry extends AttributionRow {
  platform: string;
  posts: number;
  revenuePerPost: number;
  revenuePerSession: number;
}

export interface CampaignAttributionEntry extends AttributionRow {
  campaign: string;
  posts: number;
}

export interface AttributionReport {
  period: AttributionPeriod;
  platform: string | null;
  totals: AttributionRow & { posts: number };
  topPosts: PostAttributionEntry[];
  byPlatform: PlatformAttributionEntry[];
  byCampaign: CampaignAttributionEntry[];
}

export async function getPostAttribution(opts: {
  period: AttributionPeriod;
  platform?: string | null;
}): Promise<AttributionReport> {
  const period = opts.period;
  const platform = opts.platform?.trim() || null;
  const cutoff = cutoffForPeriod(period);

  const conds = [];
  if (cutoff) conds.push(gte(postAttributionTable.date, cutoff));
  if (platform) conds.push(eq(postAttributionTable.platform, platform));

  const rows = await db
    .select()
    .from(postAttributionTable)
    .where(conds.length ? and(...conds) : undefined);

  const postIds = [...new Set(rows.map((r) => r.postId))];
  const postMap = new Map<number, SocialPost>();
  if (postIds.length > 0) {
    const posts = await db
      .select()
      .from(socialPostsTable)
      .where(inArray(socialPostsTable.id, postIds));
    for (const p of posts) postMap.set(p.id, p);
  }

  let totSessions = 0;
  let totConversions = 0;
  let totRevenue = 0;

  const perPost = new Map<
    number,
    { sessions: number; conversions: number; revenue: number; platforms: Set<string>; campaign: string }
  >();
  const perPlatform = new Map<
    string,
    { sessions: number; conversions: number; revenue: number; posts: Set<number> }
  >();
  const perCampaign = new Map<
    string,
    { sessions: number; conversions: number; revenue: number; posts: Set<number> }
  >();

  for (const r of rows) {
    const sessions = r.sessions;
    const conversions = r.conversions;
    const revenue = Number(r.revenue);
    totSessions += sessions;
    totConversions += conversions;
    totRevenue += revenue;

    const post = perPost.get(r.postId) ?? {
      sessions: 0,
      conversions: 0,
      revenue: 0,
      platforms: new Set<string>(),
      campaign: r.campaign,
    };
    post.sessions += sessions;
    post.conversions += conversions;
    post.revenue += revenue;
    post.platforms.add(r.platform);
    perPost.set(r.postId, post);

    const plat = perPlatform.get(r.platform) ?? {
      sessions: 0,
      conversions: 0,
      revenue: 0,
      posts: new Set<number>(),
    };
    plat.sessions += sessions;
    plat.conversions += conversions;
    plat.revenue += revenue;
    plat.posts.add(r.postId);
    perPlatform.set(r.platform, plat);

    const camp = perCampaign.get(r.campaign) ?? {
      sessions: 0,
      conversions: 0,
      revenue: 0,
      posts: new Set<number>(),
    };
    camp.sessions += sessions;
    camp.conversions += conversions;
    camp.revenue += revenue;
    camp.posts.add(r.postId);
    perCampaign.set(r.campaign, camp);
  }

  const topPosts: PostAttributionEntry[] = [...perPost.entries()]
    .map(([postId, v]) => {
      const post = postMap.get(postId);
      return {
        postId,
        title: post?.title ?? `Post #${postId}`,
        status: post?.status ?? "published",
        websiteId: post?.websiteId ?? null,
        campaign: v.campaign,
        platforms: [...v.platforms].sort(),
        sessions: v.sessions,
        conversions: v.conversions,
        revenue: +v.revenue.toFixed(2),
        conversionRatePct: rate(v.conversions, v.sessions),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const byPlatform: PlatformAttributionEntry[] = [...perPlatform.entries()]
    .map(([plat, v]) => ({
      platform: plat,
      sessions: v.sessions,
      conversions: v.conversions,
      revenue: +v.revenue.toFixed(2),
      conversionRatePct: rate(v.conversions, v.sessions),
      posts: v.posts.size,
      revenuePerPost: v.posts.size > 0 ? +(v.revenue / v.posts.size).toFixed(2) : 0,
      revenuePerSession: v.sessions > 0 ? +(v.revenue / v.sessions).toFixed(2) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const byCampaign: CampaignAttributionEntry[] = [...perCampaign.entries()]
    .map(([campaign, v]) => ({
      campaign,
      sessions: v.sessions,
      conversions: v.conversions,
      revenue: +v.revenue.toFixed(2),
      conversionRatePct: rate(v.conversions, v.sessions),
      posts: v.posts.size,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  return {
    period,
    platform,
    totals: {
      sessions: totSessions,
      conversions: totConversions,
      revenue: +totRevenue.toFixed(2),
      conversionRatePct: rate(totConversions, totSessions),
      posts: perPost.size,
    },
    topPosts,
    byPlatform,
    byCampaign,
  };
}

/**
 * Compact attribution summary for the AI portfolio insight context. Surfaces
 * platform conversion-rate gaps and the best/worst performers so the model can
 * recommend reallocating effort across channels.
 */
export async function buildAttributionContext(): Promise<Record<string, unknown> | null> {
  const report = await getPostAttribution({ period: "30d" });
  if (report.totals.sessions === 0) return null;
  return {
    windowDays: 30,
    totals: report.totals,
    byPlatform: report.byPlatform.map((p) => ({
      platform: p.platform,
      sessions: p.sessions,
      conversions: p.conversions,
      revenue: p.revenue,
      conversionRatePct: p.conversionRatePct,
      posts: p.posts,
      revenuePerPost: p.revenuePerPost,
    })),
    topPosts: report.topPosts.slice(0, 5).map((p) => ({
      title: p.title,
      platforms: p.platforms,
      campaign: p.campaign,
      revenue: p.revenue,
      conversions: p.conversions,
      conversionRatePct: p.conversionRatePct,
    })),
  };
}
