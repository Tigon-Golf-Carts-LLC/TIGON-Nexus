import {
  db,
  websiteDailyMetricsTable,
  gbpLocationDailyTable,
  adCampaignDailyTable,
  coreWebVitalsSamplesTable,
  serpRankSnapshotsTable,
} from "@workspace/db";
import { sql, eq, isNotNull, and } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

// Number of months of continuous history required before a year-over-year
// comparison becomes meaningful (a full prior year plus the current period).
export const YOY_THRESHOLD_MONTHS = 13;

const DAYS_PER_MONTH = 30.44;

// Minimum fraction of days within the required horizon that must actually have a
// daily-metrics row before YoY is considered available. Guards against sparse or
// gapped history that spans 13+ months but lacks the continuous daily coverage a
// meaningful year-over-year comparison needs.
const YOY_COVERAGE_THRESHOLD = 0.9;

type CoverageStatus = "first_party" | "beyond" | "building";

interface RetentionSourceDef {
  key: string;
  label: string;
  category: string;
  // Upstream platform's own data-retention window in months. `null` means the
  // platform is first-party (we are the system of record — no upstream limit).
  platformRetentionMonths: number | null;
  note: string;
  // Resolver returns the date range + row count of history we hold.
  resolve: () => Promise<{
    earliest: string | null;
    latest: string | null;
    points: number;
  }>;
}

async function rangeFor(
  dateCol: PgColumn,
  table: PgTable,
  where?: SQL,
): Promise<{ earliest: string | null; latest: string | null; points: number }> {
  const [row] = await db
    .select({
      earliest: sql<string | null>`min(${dateCol})`,
      latest: sql<string | null>`max(${dateCol})`,
      points: sql<number>`count(*)::int`,
    })
    .from(table)
    .where(where ?? sql`true`);
  return {
    earliest: row?.earliest ?? null,
    latest: row?.latest ?? null,
    points: Number(row?.points ?? 0),
  };
}

// Honest registry. Each source maps to a real seeded series table; held history
// is computed live from min/max of that table — never hardcoded or backfilled.
const RETENTION_SOURCES: RetentionSourceDef[] = [
  {
    key: "google_search_console",
    label: "Google Search Console",
    category: "Organic Search",
    platformRetentionMonths: 16,
    note: "GSC discards Search Analytics data older than 16 months. Beyond that, our archive is the only record.",
    resolve: () =>
      rangeFor(websiteDailyMetricsTable.date, websiteDailyMetricsTable),
  },
  {
    key: "google_analytics",
    label: "Google Analytics 4",
    category: "Web Analytics",
    platformRetentionMonths: 14,
    note: "GA4 user/event-scoped data expires after 14 months by default. Aggregated history beyond that lives here.",
    resolve: () =>
      rangeFor(
        websiteDailyMetricsTable.date,
        websiteDailyMetricsTable,
        isNotNull(websiteDailyMetricsTable.sessions),
      ),
  },
  {
    key: "google_business",
    label: "Google Business Profile",
    category: "Local",
    platformRetentionMonths: 6,
    note: "GBP performance insights only expose ~6 months. Older location trends are preserved here.",
    resolve: () => rangeFor(gbpLocationDailyTable.date, gbpLocationDailyTable),
  },
  {
    key: "paid_advertising",
    label: "Paid Advertising (Google / Microsoft Ads)",
    category: "Paid",
    platformRetentionMonths: 36,
    note: "Microsoft Advertising prunes detailed reports after ~36 months. We retain full daily campaign history.",
    resolve: () => rangeFor(adCampaignDailyTable.date, adCampaignDailyTable),
  },
  {
    key: "core_web_vitals",
    label: "Core Web Vitals (CrUX)",
    category: "Technical",
    platformRetentionMonths: 6,
    note: "The Chrome UX Report exposes a rolling ~6-month window. Longer performance trends are archived here.",
    resolve: () =>
      rangeFor(
        coreWebVitalsSamplesTable.sampleDate,
        coreWebVitalsSamplesTable,
      ),
  },
  {
    key: "serp_share_of_voice",
    label: "SERP / Share of Voice",
    category: "Competitive",
    platformRetentionMonths: null,
    note: "First-party rank tracking — there is no upstream provider. This archive is the sole system of record.",
    resolve: () =>
      rangeFor(serpRankSnapshotsTable.snapshotDate, serpRankSnapshotsTable),
  },
];

function monthsBetween(earliest: string | null, latest: string | null): number {
  if (!earliest || !latest) return 0;
  const ms = new Date(latest).getTime() - new Date(earliest).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.round((ms / 86_400_000 / DAYS_PER_MONTH) * 10) / 10;
}

export interface ArchiveSource {
  key: string;
  label: string;
  category: string;
  platformRetentionMonths: number | null;
  note: string;
  earliest: string | null;
  latest: string | null;
  points: number;
  heldMonths: number;
  coverageStatus: CoverageStatus;
  // Months of history beyond the platform's own retention window (>= 0).
  monthsBeyondPlatform: number;
  yoyEligible: boolean;
}

export interface DataArchive {
  generatedAt: string;
  yoyThresholdMonths: number;
  totals: {
    sources: number;
    sourcesBeyondPlatform: number;
    yoyEligibleSources: number;
    totalDataPoints: number;
  };
  sources: ArchiveSource[];
}

export async function getDataArchive(): Promise<DataArchive> {
  const sources: ArchiveSource[] = await Promise.all(
    RETENTION_SOURCES.map(async (def) => {
      const { earliest, latest, points } = await def.resolve();
      const heldMonths = monthsBetween(earliest, latest);
      let coverageStatus: CoverageStatus;
      let monthsBeyondPlatform = 0;
      if (def.platformRetentionMonths == null) {
        coverageStatus = "first_party";
      } else if (heldMonths >= def.platformRetentionMonths) {
        coverageStatus = "beyond";
        monthsBeyondPlatform =
          Math.round((heldMonths - def.platformRetentionMonths) * 10) / 10;
      } else {
        coverageStatus = "building";
      }
      return {
        key: def.key,
        label: def.label,
        category: def.category,
        platformRetentionMonths: def.platformRetentionMonths,
        note: def.note,
        earliest,
        latest,
        points,
        heldMonths,
        coverageStatus,
        monthsBeyondPlatform,
        yoyEligible: heldMonths >= YOY_THRESHOLD_MONTHS,
      };
    }),
  );

  return {
    generatedAt: new Date().toISOString(),
    yoyThresholdMonths: YOY_THRESHOLD_MONTHS,
    totals: {
      sources: sources.length,
      sourcesBeyondPlatform: sources.filter(
        (s) => s.coverageStatus === "beyond",
      ).length,
      yoyEligibleSources: sources.filter((s) => s.yoyEligible).length,
      totalDataPoints: sources.reduce((acc, s) => acc + s.points, 0),
    },
    sources,
  };
}

/**
 * Whether a website has enough continuous daily history for a year-over-year
 * comparison. Returns the span in days and the computed availability flag.
 */
export async function yoyAvailabilityForWebsite(
  websiteId: number,
): Promise<{ available: boolean; spanDays: number }> {
  const [row] = await db
    .select({
      earliest: sql<string | null>`min(${websiteDailyMetricsTable.date})`,
      latest: sql<string | null>`max(${websiteDailyMetricsTable.date})`,
      distinctDays: sql<number>`count(distinct ${websiteDailyMetricsTable.date})`,
    })
    .from(websiteDailyMetricsTable)
    .where(eq(websiteDailyMetricsTable.websiteId, websiteId));

  if (!row?.earliest || !row?.latest) {
    return { available: false, spanDays: 0 };
  }
  const spanDays = Math.round(
    (new Date(row.latest).getTime() - new Date(row.earliest).getTime()) /
      86_400_000,
  );
  const requiredDays = YOY_THRESHOLD_MONTHS * DAYS_PER_MONTH;
  // Require both a long-enough span AND dense daily coverage within it, so that
  // intermittent rows spanning 13+ months don't falsely enable YoY.
  const distinctDays = Number(row.distinctDays ?? 0);
  const coverageOk = distinctDays >= requiredDays * YOY_COVERAGE_THRESHOLD;
  return {
    available: spanDays >= requiredDays && coverageOk,
    spanDays,
  };
}

/**
 * Prior-year daily series aligned to the current window for a website. Returns
 * an empty array when YoY is unavailable (no backfill — honest absence).
 */
export async function yoySeriesForWebsite(
  websiteId: number,
  currentDates: Date[],
): Promise<
  Array<{
    date: string;
    clicks: number;
    impressions: number;
    sessions: number | null;
  }>
> {
  const { available } = await yoyAvailabilityForWebsite(websiteId);
  if (!available || currentDates.length === 0) return [];

  const priorStart = new Date(currentDates[0]!);
  priorStart.setUTCFullYear(priorStart.getUTCFullYear() - 1);
  const priorEnd = new Date(currentDates[currentDates.length - 1]!);
  priorEnd.setUTCFullYear(priorEnd.getUTCFullYear() - 1);

  const rows = await db
    .select({
      date: websiteDailyMetricsTable.date,
      clicks: websiteDailyMetricsTable.clicks,
      impressions: websiteDailyMetricsTable.impressions,
      sessions: websiteDailyMetricsTable.sessions,
    })
    .from(websiteDailyMetricsTable)
    .where(
      and(
        eq(websiteDailyMetricsTable.websiteId, websiteId),
        sql`${websiteDailyMetricsTable.date} >= ${priorStart}`,
        sql`${websiteDailyMetricsTable.date} <= ${priorEnd}`,
      ),
    )
    .orderBy(websiteDailyMetricsTable.date);

  return rows.map((r) => ({
    date: String(r.date),
    clicks: r.clicks,
    impressions: r.impressions,
    sessions: r.sessions ?? null,
  }));
}
