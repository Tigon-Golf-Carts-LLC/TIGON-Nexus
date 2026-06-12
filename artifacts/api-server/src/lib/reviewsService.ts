import {
  db,
  websitesTable,
  gbpLocationsTable,
  gbpLocationDailyTable,
  gbpReviewsTable,
  gbpReviewResponsesTable,
  syncJobsTable,
  type GbpLocation,
} from "@workspace/db";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { writeAuditLog } from "./auditLog";
import { createAlert } from "./alertService";
import { logger } from "./logger";

const MODEL = "claude-sonnet-4-6";

// ── Deterministic generators (shared shape with scripts/seedPhase88) ─────────
// IMPORTANT: hashString / mulberry32 / dayNumber and every generator below must
// stay byte-identical with scripts/src/seedPhase88.ts so the seed and the live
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

function dowFactor(day: number): number {
  const dow = ((day % 7) + 7 + 4) % 7;
  return dow === 0 || dow === 6 ? 1.18 : 1.0; // weekends busier for retail visits
}

// ── Static location model (mirror seed) ──────────────────────────────────────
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

export type LocationDef = {
  locationName: string;
  addressLine: string;
  city: string;
  state: string;
  phone: string;
  placeId: string;
};

export function locationForSite(domain: string): LocationDef {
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

// ── Local-search daily performance ───────────────────────────────────────────
export type LocalDaily = {
  searchViews: number;
  mapViews: number;
  directionRequests: number;
  calls: number;
};

export function localDailyForDay(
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

// ── Reviews ──────────────────────────────────────────────────────────────────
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

export type GeneratedReview = {
  externalId: string;
  authorName: string;
  rating: number;
  text: string;
  reviewedAt: Date;
};

export function reviewsForSiteDay(
  domain: string,
  clicks7d: number,
  day: number,
): GeneratedReview[] {
  const dayRng = mulberry32(hashString(`${domain}|review|${day}`));
  // Bigger sites attract more reviews; ~0.1–0.5 reviews/day typical.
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

export const REVIEW_SITE_COUNT = 8;

async function reviewSites() {
  const websites = await db.select().from(websitesTable);
  return [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0) || a.id - b.id)
    .slice(0, REVIEW_SITE_COUNT);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

// ── Ingestion ────────────────────────────────────────────────────────────────
export type ReviewsRunResult = {
  locationsIngested: number;
  newReviews: number;
  alertsRaised: number;
  message: string;
};

export async function runReviewsIngestion(opts?: {
  actorUserId?: number | null;
  actorEmail?: string | null;
  triggeredBy?: string;
}): Promise<ReviewsRunResult> {
  const sites = await reviewSites();
  const date = todayStr();
  const day = dayNumber(date);
  const dayStart = new Date(day * 86400000);

  let locationsIngested = 0;
  let newReviews = 0;
  let alertsRaised = 0;

  for (const site of sites) {
    const def = locationForSite(site.domain);
    // Upsert location by placeId.
    let location = await db.query.gbpLocationsTable.findFirst({
      where: eq(gbpLocationsTable.placeId, def.placeId),
    });
    if (!location) {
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
        .returning();
      location = inserted[0];
      if (!location) {
        location = await db.query.gbpLocationsTable.findFirst({
          where: eq(gbpLocationsTable.placeId, def.placeId),
        });
      }
    }
    if (!location || !location.enabled) continue;
    locationsIngested++;

    // Today's local-search performance (idempotent).
    const m = localDailyForDay(site.domain, site.clicks7d ?? 0, day);
    await db
      .insert(gbpLocationDailyTable)
      .values({
        locationId: location.id,
        date: dayStart,
        searchViews: m.searchViews,
        mapViews: m.mapViews,
        directionRequests: m.directionRequests,
        calls: m.calls,
      })
      .onConflictDoNothing();

    // Today's reviews — only newly inserted rows raise alerts.
    for (const rev of reviewsForSiteDay(site.domain, site.clicks7d ?? 0, day)) {
      const inserted = await db
        .insert(gbpReviewsTable)
        .values({
          locationId: location.id,
          websiteId: site.id,
          externalId: rev.externalId,
          authorName: rev.authorName,
          rating: rev.rating,
          text: rev.text,
          responseStatus: "none",
          reviewedAt: rev.reviewedAt,
        })
        .onConflictDoNothing()
        .returning();
      const row = inserted[0];
      if (!row) continue;
      newReviews++;
      if (row.rating <= 3) {
        const alert = await createAlert(
          {
            type: "negative_review",
            severity: row.rating <= 1 ? "high" : "medium",
            websiteId: site.id,
            title: `${row.rating}★ review for ${location.locationName}`,
            message: `${row.authorName} left a ${row.rating}-star review: "${row.text}". Draft a response in Reviews & Local Reputation.`,
            metric: "rating",
            value: row.rating,
            payload: {
              reviewId: row.id,
              locationId: location.id,
              author: row.authorName,
            },
            dedupeKey: `negative_review:${row.id}`,
          },
          { userId: opts?.actorUserId ?? null, email: opts?.actorEmail ?? null },
        );
        if (alert) alertsRaised++;
      }
    }
  }

  const message = `Ingested local performance & reviews across ${locationsIngested} location(s); ${newReviews} new review(s), ${alertsRaised} alert(s).`;
  await db.insert(syncJobsTable).values({
    source: "google_business",
    status: "completed",
    progress: 100,
    propertiesSynced: locationsIngested,
    completedAt: new Date(),
  });
  await writeAuditLog({
    actorUserId: opts?.actorUserId ?? null,
    actorEmail: opts?.actorEmail ?? null,
    action: "reviews.run_ingestion",
    entityType: "reviews",
    entityId: null,
    summary: message,
    metadata: {
      locationsIngested,
      newReviews,
      alertsRaised,
      triggeredBy: opts?.triggeredBy ?? "manual",
    },
  });
  logger.info({ locationsIngested, newReviews, alertsRaised }, "Reviews ingestion complete");

  return { locationsIngested, newReviews, alertsRaised, message };
}

// ── Read models ──────────────────────────────────────────────────────────────
export type ReviewPeriod = "7d" | "30d" | "90d" | "all";

function periodToFrom(period: ReviewPeriod): Date | null {
  const days = period === "7d" ? 7 : period === "30d" ? 30 : period === "90d" ? 90 : null;
  if (days == null) return null;
  return new Date(Date.now() - days * 86400000);
}

export type LocationSummary = {
  locationId: number;
  websiteId: number | null;
  domain: string | null;
  locationName: string;
  city: string;
  state: string;
  phone: string;
  avgRating: number;
  reviewCount: number;
  velocity30d: number;
  unanswered: number;
  responseRate: number;
  searchViews: number;
  mapViews: number;
  directionRequests: number;
  calls: number;
};

export type RatingTrendPoint = { date: string; avgRating: number; count: number };

export type ReviewItem = {
  id: number;
  locationId: number;
  locationName: string;
  domain: string | null;
  authorName: string;
  rating: number;
  text: string;
  responseStatus: string;
  reviewedAt: string;
  draftText: string | null;
  responsePostedAt: string | null;
};

export type LocalReputation = {
  totals: {
    avgRating: number;
    reviewCount: number;
    unanswered: number;
    negative: number;
    responseRate: number;
    searchViews: number;
    mapViews: number;
    directionRequests: number;
    calls: number;
  };
  locations: LocationSummary[];
  ratingTrend: RatingTrendPoint[];
  recentReviews: ReviewItem[];
};

export async function getLocalReputation(opts: {
  period: ReviewPeriod;
}): Promise<LocalReputation> {
  const from = periodToFrom(opts.period);

  const locations = await db
    .select({
      id: gbpLocationsTable.id,
      websiteId: gbpLocationsTable.websiteId,
      locationName: gbpLocationsTable.locationName,
      city: gbpLocationsTable.city,
      state: gbpLocationsTable.state,
      phone: gbpLocationsTable.phone,
      domain: websitesTable.domain,
    })
    .from(gbpLocationsTable)
    .leftJoin(websitesTable, eq(gbpLocationsTable.websiteId, websitesTable.id))
    .where(eq(gbpLocationsTable.enabled, true));

  const locIds = locations.map((l) => l.id);
  if (locIds.length === 0) {
    return {
      totals: {
        avgRating: 0,
        reviewCount: 0,
        unanswered: 0,
        negative: 0,
        responseRate: 0,
        searchViews: 0,
        mapViews: 0,
        directionRequests: 0,
        calls: 0,
      },
      locations: [],
      ratingTrend: [],
      recentReviews: [],
    };
  }

  // Reviews in period.
  const reviewConds = [inArray(gbpReviewsTable.locationId, locIds)];
  if (from) reviewConds.push(gte(gbpReviewsTable.reviewedAt, from));
  const reviews = await db
    .select()
    .from(gbpReviewsTable)
    .where(and(...reviewConds))
    .orderBy(asc(gbpReviewsTable.reviewedAt));

  // Local daily in period.
  const dailyConds = [inArray(gbpLocationDailyTable.locationId, locIds)];
  if (from) dailyConds.push(gte(gbpLocationDailyTable.date, from));
  const daily = await db
    .select()
    .from(gbpLocationDailyTable)
    .where(and(...dailyConds));

  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);

  type Acc = {
    sum: number;
    count: number;
    answered: number;
    unanswered: number;
    velocity30d: number;
    searchViews: number;
    mapViews: number;
    directionRequests: number;
    calls: number;
  };
  const byLoc = new Map<number, Acc>();
  for (const id of locIds) {
    byLoc.set(id, {
      sum: 0,
      count: 0,
      answered: 0,
      unanswered: 0,
      velocity30d: 0,
      searchViews: 0,
      mapViews: 0,
      directionRequests: 0,
      calls: 0,
    });
  }

  for (const r of reviews) {
    const a = byLoc.get(r.locationId);
    if (!a) continue;
    a.sum += r.rating;
    a.count++;
    if (r.responseStatus === "posted") a.answered++;
    else a.unanswered++;
    if (r.reviewedAt >= thirtyDaysAgo) a.velocity30d++;
  }
  for (const d of daily) {
    const a = byLoc.get(d.locationId);
    if (!a) continue;
    a.searchViews += d.searchViews;
    a.mapViews += d.mapViews;
    a.directionRequests += d.directionRequests;
    a.calls += d.calls;
  }

  const summaries: LocationSummary[] = locations.map((l) => {
    const a = byLoc.get(l.id)!;
    return {
      locationId: l.id,
      websiteId: l.websiteId,
      domain: l.domain ?? null,
      locationName: l.locationName,
      city: l.city,
      state: l.state,
      phone: l.phone,
      avgRating: a.count > 0 ? Math.round((a.sum / a.count) * 100) / 100 : 0,
      reviewCount: a.count,
      velocity30d: a.velocity30d,
      unanswered: a.unanswered,
      responseRate: a.count > 0 ? Math.round((a.answered / a.count) * 100) : 0,
      searchViews: a.searchViews,
      mapViews: a.mapViews,
      directionRequests: a.directionRequests,
      calls: a.calls,
    };
  });
  summaries.sort((x, y) => y.reviewCount - x.reviewCount || x.locationName.localeCompare(y.locationName));

  // Totals.
  const totalReviews = reviews.length;
  const totalSum = reviews.reduce((s, r) => s + r.rating, 0);
  const totalAnswered = reviews.filter((r) => r.responseStatus === "posted").length;
  const totalUnanswered = totalReviews - totalAnswered;
  const totalNegative = reviews.filter((r) => r.rating <= 3).length;
  const totalsLocal = daily.reduce(
    (acc, d) => {
      acc.searchViews += d.searchViews;
      acc.mapViews += d.mapViews;
      acc.directionRequests += d.directionRequests;
      acc.calls += d.calls;
      return acc;
    },
    { searchViews: 0, mapViews: 0, directionRequests: 0, calls: 0 },
  );

  // Rating trend: weekly average over the period.
  const weekBuckets = new Map<number, { sum: number; count: number }>();
  for (const r of reviews) {
    const day = Math.floor(r.reviewedAt.getTime() / 86400000);
    const week = Math.floor(day / 7);
    const b = weekBuckets.get(week) ?? { sum: 0, count: 0 };
    b.sum += r.rating;
    b.count++;
    weekBuckets.set(week, b);
  }
  const ratingTrend: RatingTrendPoint[] = [...weekBuckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([week, b]) => ({
      date: new Date(week * 7 * 86400000).toISOString().slice(0, 10),
      avgRating: Math.round((b.sum / b.count) * 100) / 100,
      count: b.count,
    }));

  // Recent reviews feed (latest 25).
  const recentReviews = await listReviews({ period: opts.period, limit: 25 });

  return {
    totals: {
      avgRating: totalReviews > 0 ? Math.round((totalSum / totalReviews) * 100) / 100 : 0,
      reviewCount: totalReviews,
      unanswered: totalUnanswered,
      negative: totalNegative,
      responseRate: totalReviews > 0 ? Math.round((totalAnswered / totalReviews) * 100) : 0,
      ...totalsLocal,
    },
    locations: summaries,
    ratingTrend,
    recentReviews,
  };
}

export async function listReviews(opts: {
  locationId?: number;
  status?: string;
  period?: ReviewPeriod;
  limit?: number;
}): Promise<ReviewItem[]> {
  const from = opts.period ? periodToFrom(opts.period) : null;
  const conds = [];
  if (opts.locationId != null) conds.push(eq(gbpReviewsTable.locationId, opts.locationId));
  if (from) conds.push(gte(gbpReviewsTable.reviewedAt, from));
  if (opts.status === "unanswered") {
    conds.push(inArray(gbpReviewsTable.responseStatus, ["none", "draft"]));
  } else if (opts.status === "negative") {
    conds.push(inArray(gbpReviewsTable.rating, [1, 2, 3]));
  } else if (opts.status === "answered") {
    conds.push(eq(gbpReviewsTable.responseStatus, "posted"));
  }

  const rows = await db
    .select({
      id: gbpReviewsTable.id,
      locationId: gbpReviewsTable.locationId,
      authorName: gbpReviewsTable.authorName,
      rating: gbpReviewsTable.rating,
      text: gbpReviewsTable.text,
      responseStatus: gbpReviewsTable.responseStatus,
      reviewedAt: gbpReviewsTable.reviewedAt,
      locationName: gbpLocationsTable.locationName,
      domain: websitesTable.domain,
      draftText: gbpReviewResponsesTable.draftText,
      postedAt: gbpReviewResponsesTable.postedAt,
    })
    .from(gbpReviewsTable)
    .innerJoin(gbpLocationsTable, eq(gbpReviewsTable.locationId, gbpLocationsTable.id))
    .leftJoin(websitesTable, eq(gbpReviewsTable.websiteId, websitesTable.id))
    .leftJoin(
      gbpReviewResponsesTable,
      eq(gbpReviewResponsesTable.reviewId, gbpReviewsTable.id),
    )
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(gbpReviewsTable.reviewedAt))
    .limit(opts.limit ?? 100);

  return rows.map((r) => ({
    id: r.id,
    locationId: r.locationId,
    locationName: r.locationName,
    domain: r.domain ?? null,
    authorName: r.authorName,
    rating: r.rating,
    text: r.text,
    responseStatus: r.responseStatus,
    reviewedAt: r.reviewedAt.toISOString(),
    draftText: r.draftText ?? null,
    responsePostedAt: r.postedAt ? r.postedAt.toISOString() : null,
  }));
}

// ── AI-drafted responses + human-approval gate ───────────────────────────────
function fallbackDraft(authorName: string, rating: number, locationName: string): string {
  const first = authorName.split(" ")[0];
  if (rating >= 4) {
    return `Thank you so much for the kind words, ${first}! The whole team at ${locationName} is thrilled you had a great experience. We appreciate your business and look forward to seeing you again on the course. — The Tigon Golf Carts Team`;
  }
  return `Hi ${first}, thank you for sharing your feedback — we're sorry your experience at ${locationName} fell short of expectations. We take this seriously and would like to make it right. Please reach out to our team directly so we can resolve this for you. — The Tigon Golf Carts Team`;
}

async function generateDraftText(
  authorName: string,
  rating: number,
  reviewText: string,
  locationName: string,
): Promise<{ text: string; ai: boolean }> {
  const prompt = `You are the customer-care voice of Tigon Golf Carts, a premium golf cart dealership. Write a warm, professional, on-brand public response to the Google review below. Keep it to 2-4 sentences. Be specific and human, never generic or robotic. ${
    rating <= 3
      ? "This is a negative review — acknowledge the issue sincerely, apologize, and invite them to contact the team to make it right. Do not be defensive."
      : "This is a positive review — thank them genuinely and warmly."
  } Sign off as "— The Tigon Golf Carts Team". Respond with ONLY the response text, no preamble or quotes.

Location: ${locationName}
Reviewer: ${authorName}
Rating: ${rating} stars
Review: "${reviewText}"`;

  try {
    const message = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 512,
      messages: [{ role: "user", content: prompt }],
    });
    const block = message.content.find((b) => b.type === "text");
    const text = block && block.type === "text" ? block.text.trim() : "";
    if (text) return { text, ai: true };
  } catch (err) {
    logger.error({ err }, "Anthropic review draft failed; using fallback");
  }
  return { text: fallbackDraft(authorName, rating, locationName), ai: false };
}

export class ReviewNotFoundError extends Error {}
export class ResponseGateError extends Error {}

export async function draftResponse(
  reviewId: number,
  actor?: { userId?: number | null; email?: string | null },
): Promise<{ reviewId: number; draftText: string; status: string; generatedByAi: boolean }> {
  const review = await db.query.gbpReviewsTable.findFirst({
    where: eq(gbpReviewsTable.id, reviewId),
  });
  if (!review) throw new ReviewNotFoundError("Review not found");
  if (review.responseStatus === "posted") {
    throw new ResponseGateError("A response has already been posted for this review");
  }
  const location = await db.query.gbpLocationsTable.findFirst({
    where: eq(gbpLocationsTable.id, review.locationId),
  });
  const locationName = location?.locationName ?? "Tigon Golf Carts";

  const { text, ai } = await generateDraftText(
    review.authorName,
    review.rating,
    review.text,
    locationName,
  );

  const existing = await db.query.gbpReviewResponsesTable.findFirst({
    where: eq(gbpReviewResponsesTable.reviewId, reviewId),
  });
  if (existing) {
    await db
      .update(gbpReviewResponsesTable)
      .set({ draftText: text, status: "draft", generatedByAi: ai, updatedAt: new Date() })
      .where(eq(gbpReviewResponsesTable.reviewId, reviewId));
  } else {
    await db.insert(gbpReviewResponsesTable).values({
      reviewId,
      draftText: text,
      status: "draft",
      generatedByAi: ai,
    });
  }
  await db
    .update(gbpReviewsTable)
    .set({ responseStatus: "draft" })
    .where(eq(gbpReviewsTable.id, reviewId));

  await writeAuditLog({
    actorUserId: actor?.userId ?? null,
    actorEmail: actor?.email ?? null,
    action: "reviews.response_drafted",
    entityType: "review",
    entityId: reviewId,
    summary: `Drafted ${ai ? "AI " : ""}response for ${review.rating}★ review by ${review.authorName}`,
    metadata: { reviewId, generatedByAi: ai },
  });

  return { reviewId, draftText: text, status: "draft", generatedByAi: ai };
}

/**
 * Approve a drafted response and (simulate) posting it to the GBP API.
 * GATE: a draft MUST exist first — responses are never auto-posted.
 */
export async function approveAndPostResponse(
  reviewId: number,
  actor: { userId?: number | null; email?: string | null },
  editedText?: string,
): Promise<{ reviewId: number; status: string; postedAt: string }> {
  const review = await db.query.gbpReviewsTable.findFirst({
    where: eq(gbpReviewsTable.id, reviewId),
  });
  if (!review) throw new ReviewNotFoundError("Review not found");

  const response = await db.query.gbpReviewResponsesTable.findFirst({
    where: eq(gbpReviewResponsesTable.reviewId, reviewId),
  });
  if (!response) {
    throw new ResponseGateError("No draft to approve — draft a response before posting");
  }
  if (response.status === "posted") {
    throw new ResponseGateError("This response has already been posted");
  }

  const finalText = (editedText ?? response.draftText).trim();
  if (!finalText) throw new ResponseGateError("Response text cannot be empty");

  const now = new Date();
  await db
    .update(gbpReviewResponsesTable)
    .set({
      draftText: finalText,
      status: "posted",
      approvedByEmail: actor.email ?? null,
      approvedAt: now,
      postedAt: now,
      updatedAt: now,
    })
    .where(eq(gbpReviewResponsesTable.reviewId, reviewId));
  await db
    .update(gbpReviewsTable)
    .set({ responseStatus: "posted" })
    .where(eq(gbpReviewsTable.id, reviewId));

  await writeAuditLog({
    actorUserId: actor.userId ?? null,
    actorEmail: actor.email ?? null,
    action: "reviews.response_posted",
    entityType: "review",
    entityId: reviewId,
    summary: `Approved & posted response to ${review.rating}★ review by ${review.authorName}`,
    metadata: { reviewId },
  });

  return { reviewId, status: "posted", postedAt: now.toISOString() };
}
