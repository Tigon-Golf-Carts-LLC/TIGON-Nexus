import {
  db,
  websitesTable,
  websiteTopQueriesTable,
  websitePriorityKeywordsTable,
  websiteCompetitorsTable,
  websiteSerpConfigTable,
  serpRankSnapshotsTable,
  serpFeatureOwnershipTable,
} from "@workspace/db";
import { eq, desc } from "drizzle-orm";

/**
 * Deterministic backfill for Phase 8.1: Competitors & Share of Voice.
 *
 * For a deterministic subset of tracked websites it seeds priority keywords
 * (promoted from top queries + a manual pool), named competitors, a SERP
 * tracking config, and a history of rank snapshots + SERP-feature ownership.
 *
 * The rank/feature generators MUST stay byte-for-byte identical to those in
 * `artifacts/api-server/src/lib/serpService.ts` so that snapshots appended by
 * the live tracking job continue the same deterministic trend lines.
 *
 * Re-running is safe — it clears and re-inserts the Phase 8 tables.
 */

// ── Deterministic generators (mirror serpService.ts exactly) ─────────────────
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

function rankForDate(entityDomain: string, keyword: string, day: number): number | null {
  const base = 1 + Math.floor(mulberry32(hashString(`${entityDomain}|${keyword}`))() * 26);
  const wobble = Math.floor(mulberry32(hashString(`${entityDomain}|${keyword}|${day}`))() * 7) - 3;
  const trendDir = mulberry32(hashString(`${entityDomain}|${keyword}|trend`))() < 0.5 ? -1 : 1;
  const trend = Math.round((trendDir * (day % 30)) / 10);
  const pos = base + wobble + trend;
  if (pos < 1) return 1;
  if (pos > 50) return null;
  return pos;
}

const SERP_FEATURES = [
  "ai_overview",
  "featured_snippet",
  "image_pack",
  "shopping",
  "local_pack",
] as const;
type SerpFeature = (typeof SERP_FEATURES)[number];

function featureOwnerForDate(
  keyword: string,
  feature: SerpFeature,
  entities: string[],
  day: number,
): string | null {
  const rng = mulberry32(hashString(`${keyword}|${feature}|${Math.floor(day / 7)}`));
  if (rng() < 0.25) return null;
  const idx = Math.floor(rng() * entities.length);
  return entities[idx] ?? null;
}

// ── Seed pools ───────────────────────────────────────────────────────────────
const COMPETITOR_POOL: { domain: string; label: string }[] = [
  { domain: "clubcar.com", label: "Club Car" },
  { domain: "ezgo.txtsv.com", label: "E-Z-GO" },
  { domain: "yamahagolfcar.com", label: "Yamaha Golf-Car" },
  { domain: "iconelectricvehicles.com", label: "ICON EV" },
  { domain: "evolutionelectricvehicles.com", label: "Evolution" },
  { domain: "advancedev.com", label: "Advanced EV" },
  { domain: "gariacars.com", label: "Garia" },
  { domain: "bintelligolfcarts.com", label: "Bintelli" },
];

const MANUAL_KEYWORDS = [
  "electric golf cart",
  "lithium golf cart battery",
  "street legal golf cart",
  "golf cart accessories",
  "6 passenger golf cart",
  "golf cart lift kit",
  "used golf carts near me",
  "golf cart for sale",
];

const NUM_TRACKED_SITES = 8;
const COMPETITORS_PER_SITE = 3;
const PROMOTED_KEYWORDS = 3;
const MANUAL_PER_SITE = 2;

function pick<T>(pool: T[], count: number, rand: () => number, exclude: (item: T) => boolean): T[] {
  const out: T[] = [];
  const used = new Set<number>();
  let guard = 0;
  while (out.length < count && guard < pool.length * 4) {
    guard++;
    const idx = Math.floor(rand() * pool.length);
    if (used.has(idx)) continue;
    const item = pool[idx];
    if (exclude(item)) continue;
    used.add(idx);
    out.push(item);
  }
  return out;
}

function datesFor(frequency: "daily" | "weekly"): string[] {
  const dates: string[] = [];
  const stepDays = frequency === "daily" ? 1 : 7;
  const points = frequency === "daily" ? 21 : 10;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = points - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * stepDays * 24 * 60 * 60 * 1000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

async function main() {
  const websites = await db.select().from(websitesTable);
  if (websites.length === 0) {
    console.error("No websites found — run the base seed first.");
    process.exit(1);
  }

  // Clear Phase 8 tables (children first; keyword/competitor cascades cover the rest).
  await db.delete(serpFeatureOwnershipTable);
  await db.delete(serpRankSnapshotsTable);
  await db.delete(websiteSerpConfigTable);
  await db.delete(websiteCompetitorsTable);
  await db.delete(websitePriorityKeywordsTable);

  // Deterministic tracked subset: top sites by 7-day clicks.
  const tracked = [...websites]
    .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0))
    .slice(0, NUM_TRACKED_SITES);

  let keywordCount = 0;
  let competitorCount = 0;
  let snapshotCount = 0;
  let featureCount = 0;

  for (const w of tracked) {
    const rand = mulberry32(hashString(`phase8|${w.domain}`));

    // ── Keywords: promote top queries + add manual pool entries ──────────────
    const topQueries = await db
      .select()
      .from(websiteTopQueriesTable)
      .where(eq(websiteTopQueriesTable.websiteId, w.id))
      .orderBy(desc(websiteTopQueriesTable.clicks))
      .limit(PROMOTED_KEYWORDS);

    const keywordSet = new Map<string, "manual" | "promoted">();
    for (const q of topQueries) {
      const kw = q.query.trim().toLowerCase();
      if (kw) keywordSet.set(kw, "promoted");
    }
    const manualPicks = pick(MANUAL_KEYWORDS, MANUAL_PER_SITE, rand, (k) =>
      keywordSet.has(k.toLowerCase()),
    );
    for (const k of manualPicks) {
      if (!keywordSet.has(k.toLowerCase())) keywordSet.set(k.toLowerCase(), "manual");
    }

    const keywordRows: { id: number; keyword: string }[] = [];
    for (const [keyword, source] of keywordSet) {
      const [row] = await db
        .insert(websitePriorityKeywordsTable)
        .values({ websiteId: w.id, keyword, source })
        .onConflictDoNothing()
        .returning();
      if (row) {
        keywordRows.push({ id: row.id, keyword: row.keyword });
        keywordCount++;
      }
    }
    if (keywordRows.length === 0) continue;

    // ── Competitors ──────────────────────────────────────────────────────────
    const competitors = pick(
      COMPETITOR_POOL,
      COMPETITORS_PER_SITE,
      rand,
      (c) => c.domain === w.domain,
    );
    for (const c of competitors) {
      await db
        .insert(websiteCompetitorsTable)
        .values({ websiteId: w.id, domain: c.domain, label: c.label })
        .onConflictDoNothing();
      competitorCount++;
    }
    const entities = [w.domain, ...competitors.map((c) => c.domain)];

    // ── Config ───────────────────────────────────────────────────────────────
    const frequency: "daily" | "weekly" = rand() < 0.4 ? "daily" : "weekly";
    const dates = datesFor(frequency);
    // Scheduling starts OFF — the team opts each domain in by choosing a cadence.
    // Historical snapshots below still populate so charts render immediately.
    await db
      .insert(websiteSerpConfigTable)
      .values({
        websiteId: w.id,
        frequency,
        enabled: false,
        lastTrackedAt: new Date(`${dates[dates.length - 1]}T08:00:00Z`),
      })
      .onConflictDoNothing();

    // ── Snapshot + feature history ───────────────────────────────────────────
    for (const date of dates) {
      const day = dayNumber(date);
      for (const kw of keywordRows) {
        for (const entity of entities) {
          await db
            .insert(serpRankSnapshotsTable)
            .values({
              websiteId: w.id,
              keywordId: kw.id,
              snapshotDate: date,
              entityDomain: entity,
              isUs: entity === w.domain,
              position: rankForDate(entity, kw.keyword, day),
            })
            .onConflictDoNothing();
          snapshotCount++;
        }
        for (const feature of SERP_FEATURES) {
          const owner = featureOwnerForDate(kw.keyword, feature, entities, day);
          await db
            .insert(serpFeatureOwnershipTable)
            .values({
              websiteId: w.id,
              keywordId: kw.id,
              snapshotDate: date,
              feature,
              ownerDomain: owner,
              isUs: owner === w.domain,
            })
            .onConflictDoNothing();
          featureCount++;
        }
      }
    }
  }

  console.log(
    `Phase 8 seed complete: ${keywordCount} keywords, ${competitorCount} competitors, ` +
      `${snapshotCount} rank snapshots, ${featureCount} feature rows across ${tracked.length} tracked sites.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
