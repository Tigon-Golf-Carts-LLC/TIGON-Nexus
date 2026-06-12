import {
  db,
  usersTable,
  websitesTable,
  socialPostsTable,
  socialPostTargetsTable,
  mediaAssetsTable,
  type SocialPost,
} from "@workspace/db";
import { asc } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 5 (Social Publisher): a media library plus
 * demo posts spanning every status with per-platform targets and seeded
 * analytics. Scheduled/published posts are spread across the calendar.
 *
 * Re-running is safe — it clears and re-inserts the Phase 5 tables.
 */

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRIORITY_PLATFORMS = ["meta", "x", "linkedin", "youtube"] as const;

const MEDIA = [
  { seed: "fairway", type: "image" as const, name: "fairway-cruiser.jpg" },
  { seed: "lithium", type: "image" as const, name: "lithium-upgrade.jpg" },
  { seed: "sunset", type: "image" as const, name: "sunset-ride.jpg" },
  { seed: "custom", type: "image" as const, name: "custom-build.jpg" },
  { seed: "lifted", type: "image" as const, name: "lifted-offroad.jpg" },
  { seed: "showroom", type: "image" as const, name: "showroom-lineup.jpg" },
  { seed: "demo-reel", type: "video" as const, name: "test-drive-reel.mp4" },
  { seed: "service", type: "image" as const, name: "service-bay.jpg" },
];

type Plan = {
  title: string;
  body: string;
  status: SocialPost["status"];
  platforms: readonly string[];
  // Days offset from "now": negative = past (published), positive = future (scheduled).
  dayOffset: number | null;
  mediaIdx: number[];
};

const PLANS: Plan[] = [
  {
    title: "Spring Fairway Sale",
    body: "Spring is here! Take 10% off every street-legal cart this month at Tigon Golf Carts. 🛺⛳",
    status: "published",
    platforms: ["meta", "x", "linkedin", "youtube"],
    dayOffset: -12,
    mediaIdx: [0, 2],
  },
  {
    title: "Lithium Battery Upgrade",
    body: "More range, less charging. Our lithium battery upgrade doubles your run time. Ask us how.",
    status: "published",
    platforms: ["meta", "x", "linkedin"],
    dayOffset: -7,
    mediaIdx: [1],
  },
  {
    title: "Sunset Test Drive Reel",
    body: "Golden hour hits different from the driver's seat. Book your test drive today.",
    status: "published",
    platforms: ["meta", "youtube"],
    dayOffset: -3,
    mediaIdx: [2, 6],
  },
  {
    title: "Custom Build Showcase",
    body: "One of one. See the custom build we just delivered — fully personalized, fully Tigon.",
    status: "scheduled",
    platforms: ["meta", "x", "linkedin", "youtube"],
    dayOffset: 2,
    mediaIdx: [3, 5],
  },
  {
    title: "Lifted Off-Road Edition",
    body: "Pavement optional. The new lifted off-road edition is built to go where the cart path ends.",
    status: "scheduled",
    platforms: ["meta", "x", "youtube"],
    dayOffset: 5,
    mediaIdx: [4],
  },
  {
    title: "Weekend Showroom Hours",
    body: "We're open this weekend! Swing by the showroom and find your next ride.",
    status: "scheduled",
    platforms: ["meta", "linkedin"],
    dayOffset: 9,
    mediaIdx: [5],
  },
  {
    title: "Service Department Spotlight",
    body: "Keep your cart running like new. Meet the team that keeps every Tigon on the move.",
    status: "approved",
    platforms: ["linkedin", "x"],
    dayOffset: null,
    mediaIdx: [7],
  },
  {
    title: "Trade-In Event Teaser",
    body: "Big news coming. Your old cart is worth more than you think — details soon.",
    status: "approved",
    platforms: ["meta", "x", "linkedin", "youtube"],
    dayOffset: null,
    mediaIdx: [0],
  },
  {
    title: "Holiday Gift Guide (Draft)",
    body: "Draft: roundup of the best golf cart accessories to gift this season.",
    status: "draft",
    platforms: ["meta", "linkedin"],
    dayOffset: null,
    mediaIdx: [],
  },
  {
    title: "Customer Story: The Hendersons (Draft)",
    body: "Draft: how the Henderson family uses their Tigon cart around the neighborhood every day.",
    status: "draft",
    platforms: ["meta", "youtube"],
    dayOffset: null,
    mediaIdx: [3],
  },
];

const PLATFORM_TWEAK: Record<string, (body: string) => string> = {
  meta: (b) => b,
  x: (b) => (b.length > 240 ? b.slice(0, 237) + "..." : b) + " #GolfCarts",
  linkedin: (b) => `${b}\n\nLearn more about our fleet and financing options.`,
  youtube: (b) => `${b}\n\nSubscribe for more builds, reviews, and test drives.`,
};

async function seedPhase5(): Promise<void> {
  // Ensure there is an author to attribute demo posts to.
  let author = await db.query.usersTable.findFirst({ orderBy: asc(usersTable.id) });
  if (!author) {
    [author] = await db
      .insert(usersTable)
      .values({
        clerkId: "seed_demo_author",
        email: "demo@tigongolfcarts.com",
        name: "Tigon Demo",
        role: "publisher",
      })
      .returning();
    console.log("Created demo author user (no users existed)");
  }

  const websites = await db
    .select({ id: websitesTable.id })
    .from(websitesTable)
    .orderBy(asc(websitesTable.id))
    .limit(5);

  // Reset Phase 5 tables (targets cascade from posts).
  await db.delete(socialPostsTable);
  await db.delete(mediaAssetsTable);

  // Media library.
  const insertedMedia = await db
    .insert(mediaAssetsTable)
    .values(
      MEDIA.map((m) => ({
        url:
          m.type === "video"
            ? `https://picsum.photos/seed/${m.seed}/1280/720`
            : `https://picsum.photos/seed/${m.seed}/1200/900`,
        type: m.type,
        fileName: m.name,
        width: 1200,
        height: m.type === "video" ? 720 : 900,
        uploadedByUserId: author.id,
      })),
    )
    .returning();

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  let postCount = 0;
  let targetCount = 0;

  for (let i = 0; i < PLANS.length; i++) {
    const plan = PLANS[i];
    const rand = rng(0x5eed_0000 + i);

    const scheduledFor =
      plan.dayOffset != null ? new Date(now + plan.dayOffset * dayMs) : null;
    const publishedAt = plan.status === "published" && scheduledFor ? scheduledFor : null;

    const mediaUrls = plan.mediaIdx
      .map((idx) => insertedMedia[idx]?.url)
      .filter((u): u is string => Boolean(u));

    const websiteId =
      websites.length > 0 ? websites[i % websites.length].id : null;

    const [post] = await db
      .insert(socialPostsTable)
      .values({
        title: plan.title,
        body: plan.body,
        status: plan.status,
        websiteId,
        authorUserId: author.id,
        mediaUrls,
        scheduledFor,
        publishedAt,
      })
      .returning();
    postCount++;

    for (const platform of plan.platforms) {
      const tweak = PLATFORM_TWEAK[platform] ?? ((b: string) => b);
      const isPublished = plan.status === "published";
      const reach = isPublished ? 500 + Math.floor(rand() * 9500) : 0;
      const likes = isPublished ? Math.floor(reach * (0.02 + rand() * 0.06)) : 0;
      const clicks = isPublished ? Math.floor(reach * (0.005 + rand() * 0.03)) : 0;

      await db.insert(socialPostTargetsTable).values({
        postId: post.id,
        platform,
        content: tweak(plan.body),
        status: isPublished ? "published" : "pending",
        publishedAt: isPublished ? publishedAt : null,
        externalUrl: isPublished
          ? `https://${platform}.example.com/p/${post.id}-${platform}`
          : null,
        likes,
        reach,
        clicks,
      });
      targetCount++;
    }
  }

  console.log(
    `Phase 5 seed complete: ${insertedMedia.length} media assets, ${postCount} posts, ${targetCount} targets.`,
  );
}

seedPhase5()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Phase 5 seed failed:", err);
    process.exit(1);
  });
