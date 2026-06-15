import { db, websitesTable, websiteDailyMetricsTable } from "@workspace/db";
import { eq, and, lt, asc } from "drizzle-orm";

/**
 * Deterministic backfill that extends one website's GSC daily history past the
 * 13-month Year-over-Year threshold so the YoY chart mode on Website Detail
 * actually unlocks.
 *
 * Phase 8.9 intentionally shipped YoY hidden because no seeded source held a
 * full prior year of continuous history (no backfill was in scope then). This
 * script fills that gap for the flagship site only: it prepends ~14 months of
 * continuous daily rows BEFORE the existing recent window, leaving the existing
 * rows untouched. The result is one site with >= 13 months of continuous daily
 * history, which flips `yoyAvailable` to true and populates the prior-year
 * series for the most-recent 28-day window.
 *
 * GSC-only by design (source "gsc", sessions null) to match the existing rows.
 *
 * Re-running is safe — it clears and re-inserts only the backfilled date range
 * (everything strictly before the existing earliest row), so the real recent
 * window is never modified or duplicated.
 */

const TARGET_DOMAIN = "tigongolfcarts.com";

// How far back to prepend history. 14 months comfortably clears the 13-month
// (~396 day) threshold even after the date math rounds.
const BACKFILL_MONTHS = 14;
const DAYS_PER_MONTH = 30.44;

// Deterministic PRNG (mulberry32) so the generated series is stable per run.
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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function main() {
  const [site] = await db
    .select()
    .from(websitesTable)
    .where(eq(websitesTable.domain, TARGET_DOMAIN));

  if (!site) {
    console.error(
      `Target website "${TARGET_DOMAIN}" not found — run the base seed first.`,
    );
    process.exit(1);
  }

  // Anchor the backfill to the existing earliest GSC row so the prepended
  // history is continuous with the real recent window.
  const [earliestRow] = await db
    .select({ date: websiteDailyMetricsTable.date })
    .from(websiteDailyMetricsTable)
    .where(eq(websiteDailyMetricsTable.websiteId, site.id))
    .orderBy(asc(websiteDailyMetricsTable.date))
    .limit(1);

  if (!earliestRow) {
    console.error(
      `No existing daily metrics for ${TARGET_DOMAIN} — nothing to anchor the backfill to.`,
    );
    process.exit(1);
  }

  const existingEarliest = new Date(`${earliestRow.date}T00:00:00Z`);

  // Backfill spans [start, dayBefore] where dayBefore is the day immediately
  // before the existing earliest row.
  const end = new Date(existingEarliest);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(existingEarliest);
  start.setUTCDate(start.getUTCDate() - Math.round(BACKFILL_MONTHS * DAYS_PER_MONTH));

  // Idempotency: clear only the backfill range (strictly before the existing
  // earliest row). The real recent window is preserved exactly.
  await db
    .delete(websiteDailyMetricsTable)
    .where(
      and(
        eq(websiteDailyMetricsTable.websiteId, site.id),
        lt(websiteDailyMetricsTable.date, earliestRow.date),
      ),
    );

  // Magnitudes track the existing recent window (clicks ~2.1k, impr ~31k,
  // ctr ~0.069, position ~3.85) but ramp up over time so the prior-year dashed
  // lines sit visibly below the current series — a believable growth story.
  const totalDays =
    Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;

  const rows: Array<typeof websiteDailyMetricsTable.$inferInsert> = [];
  for (let i = 0; i < totalDays; i++) {
    const day = new Date(start);
    day.setUTCDate(day.getUTCDate() + i);
    const dateStr = fmt(day);

    const rand = mulberry32(hashString(`${TARGET_DOMAIN}|${dateStr}`));

    // Linear growth from ~70% of current volume (oldest) up to ~98% just before
    // the existing window begins.
    const progress = totalDays > 1 ? i / (totalDays - 1) : 1;
    const growth = 0.7 + progress * 0.28;

    // Weekly seasonality: weekends dip.
    const dow = day.getUTCDay();
    const weekend = dow === 0 || dow === 6 ? 0.82 : 1;

    const jitter = 0.9 + rand() * 0.2;
    const clicks = Math.max(
      1,
      Math.round(2178 * growth * weekend * jitter),
    );

    const ctr = 0.064 + rand() * 0.008; // 6.4% – 7.2%
    const impressions = Math.max(clicks, Math.round(clicks / ctr));

    // Position improves (gets smaller) over time; worse in the past.
    const avgPosition = 4.3 - progress * 0.5 + (rand() - 0.5) * 0.6;

    rows.push({
      websiteId: site.id,
      date: dateStr,
      source: "gsc",
      clicks,
      impressions,
      ctr: ctr.toFixed(4),
      avgPosition: Math.max(1, avgPosition).toFixed(2),
      sessions: null,
    });
  }

  // Insert in chunks to stay well under parameter limits.
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db.insert(websiteDailyMetricsTable).values(rows.slice(i, i + CHUNK));
  }

  console.log(
    `YoY backfill complete for ${TARGET_DOMAIN}: ${rows.length} daily rows ` +
      `from ${fmt(start)} to ${fmt(end)} (existing window from ${earliestRow.date} preserved).`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
