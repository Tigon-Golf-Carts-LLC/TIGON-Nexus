import {
  db,
  socialPostsTable,
  socialPostTargetsTable,
  postAttributionTable,
  websitesTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 8.5: Publisher Loop (UTM Attribution).
 *
 * Assigns a deterministic campaign + UTM-tagged destination links to every
 * scheduled/published post, then generates seeded GA4-style
 * sessions/conversions/revenue (post_attribution) for published posts.
 *
 * The generators below MUST stay byte-for-byte identical to those in
 * `artifacts/api-server/src/lib/attributionService.ts` (attribution) and
 * `artifacts/api-server/src/lib/utm.ts` (UTM building). The scripts package
 * cannot import from artifacts, hence the mirrored copies. Re-running is safe —
 * it clears and re-inserts the post_attribution table.
 *
 * Global UTM settings are NOT written here: getUtmSettings() falls back to
 * DEFAULT_UTM_SETTINGS when the app_settings row is absent, and these defaults
 * are mirrored below so seeded values match live computation.
 */

// ── Deterministic generators (mirror attributionService.ts exactly) ──────────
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

const ATTRIBUTION_MAX_DAYS = 90;

type PlatformProfile = { sessionWeight: number; convRate: number; aov: number };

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

type DayAttribution = { sessions: number; conversions: number; revenue: number };

function attributionForDay(
  postId: number,
  platform: string,
  day: number,
  dayIndex: number,
): DayAttribution {
  if (dayIndex < 0) return { sessions: 0, conversions: 0, revenue: 0 };
  const profile = profileFor(platform);
  const magnitude = 40 + (hashString(`mag:${postId}`) % 80);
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

// ── UTM building (mirror utm.ts exactly) ─────────────────────────────────────
const DEFAULT_UTM_SETTINGS = {
  medium: "social",
  defaultCampaign: "social_post",
  sourceMap: {
    meta: "facebook",
    x: "twitter",
    linkedin: "linkedin",
    youtube: "youtube",
  } as Record<string, string>,
};

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "untitled"
  );
}

function defaultLandingUrl(websiteDomain: string | null): string {
  if (websiteDomain) {
    const host = websiteDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${host}/`;
  }
  return "https://tigongolfcarts.com/";
}

function buildTaggedUrl(
  url: string,
  ctx: { platform: string; postId: number; campaign: string | null },
): string {
  const params = {
    utm_source: DEFAULT_UTM_SETTINGS.sourceMap[ctx.platform] ?? ctx.platform,
    utm_medium: DEFAULT_UTM_SETTINGS.medium,
    utm_campaign: slugify(ctx.campaign?.trim() || DEFAULT_UTM_SETTINGS.defaultCampaign),
    utm_content: `post_${ctx.postId}`,
  };
  let base = url.trim();
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return base;
  }
  parsed.searchParams.set("utm_source", params.utm_source);
  parsed.searchParams.set("utm_medium", params.utm_medium);
  parsed.searchParams.set("utm_campaign", params.utm_campaign);
  parsed.searchParams.set("utm_content", params.utm_content);
  return parsed.toString();
}

// ── Seed config ──────────────────────────────────────────────────────────────
// Deterministic campaign themes assigned per post (variety for reporting).
const CAMPAIGN_POOL = [
  "spring_sale",
  "new_arrivals",
  "service_special",
  "trade_in_event",
  "fleet_deals",
  "financing_promo",
];

function campaignForPostId(postId: number): string {
  return CAMPAIGN_POOL[hashString(`camp:${postId}`) % CAMPAIGN_POOL.length];
}

async function main() {
  const posts = await db.select().from(socialPostsTable);
  if (posts.length === 0) {
    console.error("No social posts found — run the Phase 5 seed first.");
    process.exit(1);
  }

  // Clear Phase 8.5 attribution table.
  await db.delete(postAttributionTable);

  // Resolve website domains for landing URLs.
  const websiteIds = [...new Set(posts.map((p) => p.websiteId).filter((id): id is number => id != null))];
  const domainById = new Map<number, string>();
  if (websiteIds.length > 0) {
    const sites = await db
      .select()
      .from(websitesTable)
      .where(inArray(websitesTable.id, websiteIds));
    for (const s of sites) domainById.set(s.id, s.domain);
  }

  const today = dayNumberFromDate(new Date());
  let taggedCount = 0;
  let attributionRows = 0;

  for (const post of posts) {
    const relevant = post.status === "scheduled" || post.status === "published";
    if (!relevant) continue;

    const campaign = campaignForPostId(post.id);
    await db
      .update(socialPostsTable)
      .set({ utmCampaign: campaign })
      .where(eq(socialPostsTable.id, post.id));

    const domain = post.websiteId != null ? domainById.get(post.websiteId) ?? null : null;
    const landing = post.landingUrl?.trim() || defaultLandingUrl(domain);

    const targets = await db
      .select()
      .from(socialPostTargetsTable)
      .where(eq(socialPostTargetsTable.postId, post.id));

    for (const t of targets) {
      const taggedUrl = post.utmEnabled
        ? buildTaggedUrl(landing, { platform: t.platform, postId: post.id, campaign })
        : landing;
      await db
        .update(socialPostTargetsTable)
        .set({ taggedUrl })
        .where(eq(socialPostTargetsTable.id, t.id));
      taggedCount++;
    }

    // Attribution only for published posts with UTM enabled.
    if (post.status !== "published" || !post.publishedAt || post.utmEnabled === false) continue;

    const publishDay = dayNumberFromDate(post.publishedAt);
    const startDay = Math.max(publishDay, today - (ATTRIBUTION_MAX_DAYS - 1));
    const campaignSlug = slugify(campaign);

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
          campaign: campaignSlug,
          date: new Date(day * 86400000),
          sessions: a.sessions,
          conversions: a.conversions,
          revenue: a.revenue.toFixed(2),
        });
      }
    }
    for (let i = 0; i < rows.length; i += 500) {
      await db.insert(postAttributionTable).values(rows.slice(i, i + 500));
    }
    attributionRows += rows.length;
  }

  console.log(
    `Phase 8.5 seed complete: tagged ${taggedCount} post targets, ` +
      `${attributionRows} attribution rows.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
