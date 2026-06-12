import {
  db,
  websitesTable,
  websiteTechnicalConfigTable,
  type Website,
} from "@workspace/db";
import { eq } from "drizzle-orm";

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Performance component (0-100) derived from existing GSC/GA metrics:
 * average position, click-through rate, and recent clicks trend.
 */
export function computePerfScore(website: Website): number {
  const avgPos = Number(website.avgPosition7d) || 0;
  const ctr = Number(website.ctr7d) || 0; // stored as a fraction (e.g. 0.05)
  const clicksChange = Number(website.clicksChange) || 0; // percent

  // Position: rank 1 = 100, rank 21+ = 0. avgPos 0 means "no data".
  const positionScore = avgPos <= 0 ? 50 : clamp(100 - (avgPos - 1) * 5, 0, 100);
  // CTR: 10% (0.10) or better = 100.
  const ctrScore = clamp(ctr * 1000, 0, 100);
  // Trend: flat = 50, +50% = 100, -50% = 0.
  const trendScore = clamp(50 + clicksChange, 0, 100);

  return Math.round(0.4 * positionScore + 0.3 * ctrScore + 0.3 * trendScore);
}

/**
 * Recompute and persist a website's overall health score.
 * Blends the technical health score (50%) with the performance component (50%).
 * Falls back to perf-only when no crawl has produced a technical score yet.
 * Always stays an integer in [0,100] so existing consumers are unaffected.
 */
export async function recomputeHealthScore(websiteId: number): Promise<number> {
  const website = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, websiteId),
  });
  if (!website) return 50;

  const config = await db.query.websiteTechnicalConfigTable.findFirst({
    where: eq(websiteTechnicalConfigTable.websiteId, websiteId),
  });

  const perf = computePerfScore(website);
  const technical = config?.technicalScore ?? null;

  const healthScore =
    technical == null ? perf : Math.round(0.5 * technical + 0.5 * perf);

  await db
    .update(websitesTable)
    .set({ healthScore: clamp(healthScore, 0, 100), updatedAt: new Date() })
    .where(eq(websitesTable.id, websiteId));

  return healthScore;
}
