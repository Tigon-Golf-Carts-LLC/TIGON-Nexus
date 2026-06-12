import {
  db,
  websitesTable,
  websiteSearchSurfacesTable,
  youtubeVideosTable,
  merchantProductsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 4: search surfaces, YouTube channels, and
 * Google Merchant Center products for the existing seeded websites.
 *
 * Re-running is safe — it clears and re-inserts the Phase 4 tables and rewrites
 * the YouTube/Merchant summary columns on each website.
 */

// Simple deterministic PRNG (mulberry32) so output is stable across runs.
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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const SURFACES = ["web", "image", "ai_overview", "shopping", "video"] as const;

// Surface-relative weighting of clicks vs the site's web clicks baseline.
const SURFACE_WEIGHT: Record<(typeof SURFACES)[number], number> = {
  web: 1,
  image: 0.18,
  ai_overview: 0.07,
  shopping: 0.12,
  video: 0.05,
};

// Which websites have a YouTube channel / Merchant Center account connected.
// Deterministic subset so the demo shows both connected and unconnected states.
const YOUTUBE_DOMAINS = new Set([
  "tigongolfcarts.com",
  "golfcartblog.com",
  "electriccartreviews.com",
  "golfcartworld.net",
  "solarcarts.com",
]);

const MERCHANT_DOMAINS = new Set([
  "tigongolfcarts.com",
  "golfcartparts.net",
  "ezgoparts.net",
  "cartaccessories.shop",
  "clubcardealer.com",
]);

const VIDEO_TOPICS = [
  "Full Review",
  "Unboxing & First Ride",
  "Battery Range Test",
  "Maintenance Tips",
  "Lithium vs Lead-Acid",
  "Top 5 Accessories",
  "Speed Upgrade Guide",
  "Winter Storage Guide",
  "Buyer's Guide",
  "Customization Build",
];

const PRODUCT_NOUNS = [
  "48V Lithium Battery Pack",
  "All-Terrain Tire Set",
  "LED Headlight Kit",
  "Premium Seat Cover",
  "Folding Windshield",
  "Rear Flip Seat Kit",
  "Onboard Charger 15A",
  "Brush Guard Bumper",
  "Dash Storage Tray",
  "Bluetooth Sound Bar",
  "Lift Kit 6-inch",
  "Steering Wheel Wrap",
];

const PRODUCT_ISSUES = [
  "Missing GTIN",
  "Image too small",
  "Price mismatch with landing page",
  "Missing shipping info",
  "Invalid product category",
];

async function main() {
  const websites = await db.select().from(websitesTable);
  if (websites.length === 0) {
    console.error("No websites found — run the base seed first.");
    process.exit(1);
  }

  // Clear Phase 4 tables for idempotency.
  await db.delete(youtubeVideosTable);
  await db.delete(merchantProductsTable);
  await db.delete(websiteSearchSurfacesTable);

  let surfaceCount = 0;
  let videoCount = 0;
  let productCount = 0;

  for (const w of websites) {
    const seed = hashString(w.domain);
    const rand = rng(seed);

    const baseClicks = w.clicks7d || 500;
    const baseImpr = w.impressions7d || 12000;
    const basePos = Number(w.avgPosition7d) || 14;

    // ── Search surfaces ──────────────────────────────────────────────────
    for (const surface of SURFACES) {
      const weight = SURFACE_WEIGHT[surface];
      const jitter = 0.75 + rand() * 0.5;
      const clicks = Math.round(baseClicks * weight * jitter);
      const impressions = Math.round(baseImpr * weight * jitter * (1.4 + rand()));
      const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
      // Different surfaces rank differently; image/video tend to rank deeper.
      const posOffset =
        surface === "web"
          ? 0
          : surface === "shopping"
            ? -2 + rand() * 2
            : surface === "ai_overview"
              ? 1 + rand() * 3
              : 4 + rand() * 8;
      const avgPosition = Math.max(1, basePos + posOffset);
      const clicksChange = -25 + rand() * 60;
      const presencePct = surface === "ai_overview" ? Math.round(15 + rand() * 55) : null;

      await db.insert(websiteSearchSurfacesTable).values({
        websiteId: w.id,
        surface,
        clicks7d: clicks,
        impressions7d: impressions,
        ctr: ctr.toFixed(4),
        avgPosition: avgPosition.toFixed(2),
        clicksChange: clicksChange.toFixed(4),
        presencePct: presencePct != null ? presencePct.toFixed(2) : null,
      });
      surfaceCount++;
    }

    // ── YouTube ──────────────────────────────────────────────────────────
    if (YOUTUBE_DOMAINS.has(w.domain)) {
      const subscribers = Math.round(1200 + rand() * 48000);
      const numVideos = Math.round(18 + rand() * 90);
      const views28d = Math.round(8000 + rand() * 220000);
      const watchHours28d = Math.round((views28d * (0.02 + rand() * 0.05)) * 10) / 10;
      const channelId = `UC${seed.toString(36).padStart(8, "0").slice(0, 8)}${(seed % 9999)
        .toString()
        .padStart(4, "0")}`;

      await db
        .update(websitesTable)
        .set({
          youtubeChannelId: channelId,
          ytSubscribers: subscribers,
          ytViews28d: views28d,
          ytWatchHours28d: watchHours28d.toFixed(1),
          ytVideos: numVideos,
        })
        .where(eq(websitesTable.id, w.id));

      const name = w.displayName ?? w.domain;
      const topN = 6;
      for (let i = 0; i < topN; i++) {
        const topic = VIDEO_TOPICS[(seed + i) % VIDEO_TOPICS.length];
        const views = Math.round((views28d / topN) * (1.6 - i * 0.18) * (0.8 + rand() * 0.4));
        const watchHours = Math.round(views * (0.02 + rand() * 0.05) * 10) / 10;
        const likes = Math.round(views * (0.02 + rand() * 0.03));
        const comments = Math.round(likes * (0.05 + rand() * 0.15));
        const impressions = Math.round(views * (4 + rand() * 6));
        const ctr = impressions > 0 ? (views / impressions) * 100 : 0;
        const daysAgo = Math.round(3 + rand() * 120);
        const publishedAt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);

        await db.insert(youtubeVideosTable).values({
          websiteId: w.id,
          videoId: `${channelId}-v${i}`,
          title: `${name}: ${topic}`,
          views,
          watchHours: watchHours.toFixed(1),
          likes,
          comments,
          impressions,
          ctr: ctr.toFixed(4),
          publishedAt,
        });
        videoCount++;
      }
    } else {
      await db
        .update(websitesTable)
        .set({
          youtubeChannelId: null,
          ytSubscribers: null,
          ytViews28d: null,
          ytWatchHours28d: null,
          ytVideos: null,
        })
        .where(eq(websitesTable.id, w.id));
    }

    // ── Merchant Center ──────────────────────────────────────────────────
    if (MERCHANT_DOMAINS.has(w.domain)) {
      const totalProducts = Math.round(40 + rand() * 260);
      const disapproved = Math.round(totalProducts * (0.03 + rand() * 0.08));
      const pending = Math.round(totalProducts * (0.02 + rand() * 0.05));
      const active = totalProducts - disapproved - pending;
      const shoppingClicks = Math.round(baseClicks * (0.1 + rand() * 0.25));
      const shoppingImpr = Math.round(baseImpr * (0.15 + rand() * 0.4));
      const merchantId = `${(seed % 9000000) + 1000000}`;

      await db
        .update(websitesTable)
        .set({
          merchantCenterId: merchantId,
          mcProductsActive: active,
          mcProductsDisapproved: disapproved,
          mcProductsPending: pending,
          mcShoppingClicks7d: shoppingClicks,
          mcShoppingImpressions7d: shoppingImpr,
        })
        .where(eq(websitesTable.id, w.id));

      const topN = 12;
      for (let i = 0; i < topN; i++) {
        const noun = PRODUCT_NOUNS[(seed + i) % PRODUCT_NOUNS.length];
        // First few are top performers (approved), then sprinkle issues.
        let status: "approved" | "disapproved" | "pending";
        let issue: string | null = null;
        const roll = rand();
        if (i < topN - 4) {
          status = "approved";
        } else if (roll < 0.5) {
          status = "disapproved";
          issue = PRODUCT_ISSUES[(seed + i) % PRODUCT_ISSUES.length];
        } else {
          status = "pending";
        }
        const impressions = Math.round((shoppingImpr / topN) * (1.7 - i * 0.1) * (0.8 + rand() * 0.4));
        const clicks =
          status === "approved" ? Math.round(impressions * (0.01 + rand() * 0.04)) : 0;
        const price = Math.round((49 + rand() * 1450) * 100) / 100;

        await db.insert(merchantProductsTable).values({
          websiteId: w.id,
          productId: `${merchantId}-p${i}`,
          title: noun,
          status,
          issue,
          price: price.toFixed(2),
          clicks7d: clicks,
          impressions7d: impressions,
        });
        productCount++;
      }
    } else {
      await db
        .update(websitesTable)
        .set({
          merchantCenterId: null,
          mcProductsActive: null,
          mcProductsDisapproved: null,
          mcProductsPending: null,
          mcShoppingClicks7d: null,
          mcShoppingImpressions7d: null,
        })
        .where(eq(websitesTable.id, w.id));
    }
  }

  console.log(
    `Phase 4 seed complete: ${surfaceCount} search-surface rows, ${videoCount} videos, ${productCount} merchant products across ${websites.length} websites.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
