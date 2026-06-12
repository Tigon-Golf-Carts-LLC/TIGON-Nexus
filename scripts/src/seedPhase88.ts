import {
  db,
  websitesTable,
  gbpLocationsTable,
  gbpLocationDailyTable,
  gbpReviewsTable,
  gbpReviewResponsesTable,
  dataSourceSettingsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Deterministic seed for Phase 8.8: Reviews & Local Reputation.
 *
 * Seeds Google Business Profile locations (one per top site), ~120 days of
 * daily local-search performance, and a review history per location. Reviews
 * start unanswered; a handful of older positive reviews get an "answered"
 * response so the dashboard shows a realistic response rate.
 *
 * The generators below MUST stay byte-for-byte identical to those in
 * `artifacts/api-server/src/lib/reviewsService.ts`. The scripts package cannot
 * import from artifacts, hence the mirrored copies. Re-running is safe — it
 * clears and re-inserts all Phase 8.8 tables.
 */

// ── Deterministic generators (mirror reviewsService.ts exactly) ──────────────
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

function dowFactor(day: number): number {
  const dow = ((day % 7) + 7 + 4) % 7;
  return dow === 0 || dow === 6 ? 1.18 : 1.0; // weekends busier for retail visits
}

type CityDef = { city: string; state: string; areaCode: string };
const CITIES: CityDef[] = [
  { city: "Scottsdale", state: "AZ", areaCode: "480" },
  { city: "The Villages", state: "FL", areaCode: "352" },
  { city: "Hilton Head", state: "SC", areaCode: "843" },
  { city: "Myrtle Beach", state: "SC", areaCode: "843" },
  { city: "Palm Springs", state: "CA", areaCode: "760" },
  { city: "Austin", state: "TX", areaCode: "512" },
  { city: "Savannah", state: "GA", areaCode: "912" },
  { city: "Naples", state: "FL", areaCode: "239" },
  { city: "Charleston", state: "SC", areaCode: "843" },
  { city: "Peoria", state: "AZ", areaCode: "623" },
];

const STREETS = [
  "Fairway Dr",
  "Greens Blvd",
  "Cart Path Way",
  "Augusta Ave",
  "Birdie Ln",
  "Clubhouse Rd",
  "Tee Box Trail",
  "Pebble Beach Pkwy",
];

type LocationDef = {
  locationName: string;
  addressLine: string;
  city: string;
  state: string;
  phone: string;
  placeId: string;
};

function locationForSite(domain: string): LocationDef {
  const rng = mulberry32(hashString(`${domain}|gbp`));
  const c = CITIES[Math.floor(rng() * CITIES.length)];
  const streetNum = 100 + Math.floor(rng() * 8900);
  const street = STREETS[Math.floor(rng() * STREETS.length)];
  const last4 = 1000 + Math.floor(rng() * 9000);
  return {
    locationName: `Tigon Golf Carts — ${c.city}`,
    addressLine: `${streetNum} ${street}`,
    city: c.city,
    state: c.state,
    phone: `(${c.areaCode}) 555-${last4}`,
    placeId: `gbp-${(hashString(domain) >>> 0).toString(36)}`,
  };
}

type LocalDaily = {
  searchViews: number;
  mapViews: number;
  directionRequests: number;
  calls: number;
};

function localDailyForDay(
  domain: string,
  clicks7d: number,
  day: number,
): LocalDaily {
  const rng = mulberry32(hashString(`${domain}|local|${day}`));
  const base = Math.max(5, Math.round((clicks7d / 7) * 0.05));
  const f = dowFactor(day);
  const searchViews = Math.round(base * (3 + rng() * 4) * f);
  const mapViews = Math.round(searchViews * (0.4 + rng() * 0.3));
  const directionRequests = Math.round(mapViews * (0.1 + rng() * 0.15));
  const calls = Math.round(mapViews * (0.05 + rng() * 0.1));
  return { searchViews, mapViews, directionRequests, calls };
}

const AUTHORS = [
  "Robert M.",
  "Linda S.",
  "James T.",
  "Patricia K.",
  "Michael B.",
  "Barbara W.",
  "William H.",
  "Susan D.",
  "David R.",
  "Karen L.",
  "Richard P.",
  "Nancy G.",
  "Charles F.",
  "Betty C.",
  "Joseph A.",
  "Sandra V.",
];

const TEXT_5 = [
  "Absolutely love our new cart! The team made the whole process effortless and the delivery was right on time.",
  "Best golf cart dealer in the area. Knowledgeable staff and fair pricing. Highly recommend.",
  "Outstanding service from start to finish. Our lifted cart is exactly what we wanted.",
  "Great selection and the financing options made it easy. Five stars all the way.",
];
const TEXT_4 = [
  "Happy with the cart overall. Took a little longer than expected but the quality is great.",
  "Good experience and a solid product. Service desk was helpful with our accessories.",
  "Really nice carts and friendly staff. Would have liked a quicker turnaround on the trade-in.",
];
const TEXT_3 = [
  "Decent cart but the communication could have been better during the wait.",
  "It's okay. The cart works fine but a couple of accessories were missing on delivery.",
  "Average experience — the product is good but scheduling the service visit was a hassle.",
];
const TEXT_2 = [
  "Disappointed with the delays. Took weeks longer than promised and updates were rare.",
  "The cart had an issue out of the box and getting it resolved took too many calls.",
];
const TEXT_1 = [
  "Very frustrated. Paid in full and still waiting with no clear answer on delivery.",
  "Poor service after the sale. Hard to reach anyone when something went wrong.",
];

function textForRating(rating: number, r: number): string {
  const pool =
    rating === 5
      ? TEXT_5
      : rating === 4
        ? TEXT_4
        : rating === 3
          ? TEXT_3
          : rating === 2
            ? TEXT_2
            : TEXT_1;
  return pool[Math.floor(r * pool.length)];
}

function ratingForR(r: number): number {
  if (r < 0.5) return 5;
  if (r < 0.72) return 4;
  if (r < 0.85) return 3;
  if (r < 0.93) return 2;
  return 1;
}

type GeneratedReview = {
  externalId: string;
  authorName: string;
  rating: number;
  text: string;
  reviewedAt: Date;
};

function reviewsForSiteDay(
  domain: string,
  clicks7d: number,
  day: number,
): GeneratedReview[] {
  const dayRng = mulberry32(hashString(`${domain}|review|${day}`));
  const expected = Math.min(2, 0.1 + (clicks7d / 7) * 0.0006);
  const reviews: GeneratedReview[] = [];
  let n = 0;
  if (dayRng() < expected) n = 1;
  if (n === 1 && dayRng() < expected - 1) n = 2;
  for (let i = 0; i < n; i++) {
    const r = mulberry32(hashString(`${domain}|rev|${day}|${i}`));
    const rating = ratingForR(r());
    const authorName = AUTHORS[Math.floor(r() * AUTHORS.length)];
    const text = textForRating(rating, r());
    const hour = 7 + Math.floor(r() * 13);
    const minute = Math.floor(r() * 60);
    const reviewedAt = new Date(
      day * 86400000 + hour * 3600000 + minute * 60000,
    );
    const externalId = `gbprev-${(hashString(`${domain}|${day}|${i}`) >>> 0).toString(36)}`;
    reviews.push({ externalId, authorName, rating, text, reviewedAt });
  }
  return reviews;
}

const REVIEW_SITE_COUNT = 8;
const HISTORY_DAYS = 120;

// Older positive reviews already answered (gives a realistic response rate).
const ANSWERED_BEFORE_DAYS = 30;

async function main() {
  const websites = await db.select().from(websitesTable);
  if (websites.length === 0) {
    console.error("No websites found — run earlier seeds first.");
    process.exit(1);
  }
  const sites = [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0) || a.id - b.id)
    .slice(0, REVIEW_SITE_COUNT);

  // Clear Phase 8.8 tables (children first).
  await db.delete(gbpReviewResponsesTable);
  await db.delete(gbpReviewsTable);
  await db.delete(gbpLocationDailyTable);
  await db.delete(gbpLocationsTable);

  const today = dayNumber(new Date().toISOString().slice(0, 10));
  const answeredCutoff = today - ANSWERED_BEFORE_DAYS;

  let locationCount = 0;
  let dailyCount = 0;
  let reviewCount = 0;
  let responseCount = 0;

  for (const site of sites) {
    const def = locationForSite(site.domain);
    const inserted = await db
      .insert(gbpLocationsTable)
      .values({
        websiteId: site.id,
        locationName: def.locationName,
        addressLine: def.addressLine,
        city: def.city,
        state: def.state,
        phone: def.phone,
        placeId: def.placeId,
        enabled: true,
      })
      .onConflictDoNothing()
      .returning({ id: gbpLocationsTable.id });
    let locationId: number | undefined = inserted[0]?.id;
    if (locationId == null) {
      const existing = await db.query.gbpLocationsTable.findFirst({
        where: eq(gbpLocationsTable.placeId, def.placeId),
      });
      locationId = existing?.id;
    }
    if (locationId == null) continue;
    locationCount++;

    // Daily local-search performance.
    const dailyRows: (typeof gbpLocationDailyTable.$inferInsert)[] = [];
    for (let d = today - (HISTORY_DAYS - 1); d <= today; d++) {
      const m = localDailyForDay(site.domain, site.clicks7d ?? 0, d);
      dailyRows.push({
        locationId,
        date: new Date(d * 86400000),
        searchViews: m.searchViews,
        mapViews: m.mapViews,
        directionRequests: m.directionRequests,
        calls: m.calls,
      });
    }
    for (let i = 0; i < dailyRows.length; i += 500) {
      await db.insert(gbpLocationDailyTable).values(dailyRows.slice(i, i + 500));
    }
    dailyCount += dailyRows.length;

    // Review history.
    for (let d = today - (HISTORY_DAYS - 1); d <= today; d++) {
      for (const rev of reviewsForSiteDay(site.domain, site.clicks7d ?? 0, d)) {
        const answered = d < answeredCutoff && rev.rating >= 4;
        const reviewInserted = await db
          .insert(gbpReviewsTable)
          .values({
            locationId,
            websiteId: site.id,
            externalId: rev.externalId,
            authorName: rev.authorName,
            rating: rev.rating,
            text: rev.text,
            responseStatus: answered ? "posted" : "none",
            reviewedAt: rev.reviewedAt,
          })
          .onConflictDoNothing()
          .returning({ id: gbpReviewsTable.id });
        const reviewId = reviewInserted[0]?.id;
        if (reviewId == null) continue;
        reviewCount++;

        if (answered) {
          const first = rev.authorName.split(" ")[0];
          const draftText = `Thank you so much for the kind words, ${first}! The whole team at ${def.locationName} is thrilled you had a great experience. We appreciate your business and look forward to seeing you again on the course. — The Tigon Golf Carts Team`;
          const postedAt = new Date(rev.reviewedAt.getTime() + 2 * 86400000);
          await db.insert(gbpReviewResponsesTable).values({
            reviewId,
            draftText,
            status: "posted",
            generatedByAi: true,
            approvedByEmail: "team@tigongolfcarts.com",
            approvedAt: postedAt,
            postedAt,
          });
          responseCount++;
        }
      }
    }
  }

  // Default data-source setting for the GBP connector.
  await db
    .insert(dataSourceSettingsTable)
    .values({
      source: "google_business",
      label: "Google Business Profile",
      syncFrequency: "daily",
      enabled: true,
      quotaUsed: 220,
      quotaLimit: 5000,
    })
    .onConflictDoNothing();

  console.log(
    `Phase 8.8 seed complete: ${locationCount} locations, ${dailyCount} daily rows, ` +
      `${reviewCount} reviews, ${responseCount} answered responses.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
