import type { websitesTable, connectionsTable, websiteSearchSurfacesTable } from "@workspace/db";

type Website = typeof websitesTable.$inferSelect;
type Connection = typeof connectionsTable.$inferSelect;
type SearchSurface = typeof websiteSearchSurfacesTable.$inferSelect;

export const SURFACE_ORDER = ["web", "image", "ai_overview", "shopping", "video"] as const;

/**
 * Portfolio-level KPI rollup. Shared by the `/portfolio/summary` route and the
 * MCP `get_portfolio_summary` tool so both compute identical numbers.
 */
export function computePortfolioSummary(websites: Website[], connections: Connection[]) {
  const totalClicks7d = websites.reduce((sum, w) => sum + w.clicks7d, 0);
  const totalImpressions7d = websites.reduce((sum, w) => sum + w.impressions7d, 0);
  const totalSessions7d = websites.reduce((sum, w) => sum + (w.sessions7d ?? 0), 0);
  const starredWebsites = websites.filter((w) => w.starred).length;
  const activeConnections = connections.filter((c) => c.status === "connected").length;
  const newWebsites = websites.filter((w) => w.dataStatus === "new").length;

  const avgCtr7d = totalImpressions7d > 0 ? (totalClicks7d / totalImpressions7d) * 100 : 0;
  const avgPosition7d =
    websites.length > 0
      ? websites.reduce((sum, w) => sum + Number(w.avgPosition7d), 0) / websites.length
      : 0;
  const clicksChange =
    websites.length > 0
      ? websites.reduce((sum, w) => sum + Number(w.clicksChange), 0) / websites.length
      : 0;
  const impressionsChange =
    websites.length > 0
      ? websites.reduce((sum, w) => sum + Number(w.impressionsChange), 0) / websites.length
      : 0;
  const sessionsChange =
    websites.length > 0
      ? websites.reduce((sum, w) => sum + Number(w.sessionsChange ?? 0), 0) / websites.length
      : 0;

  const statusCounts = websites.reduce(
    (acc, w) => {
      acc[w.dataStatus] = (acc[w.dataStatus] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  return {
    totalWebsites: websites.length,
    starredWebsites,
    totalClicks7d,
    totalImpressions7d,
    avgCtr7d,
    avgPosition7d,
    totalSessions7d,
    clicksChange,
    impressionsChange,
    sessionsChange,
    websitesByStatus: statusCounts,
    activeConnections,
    newWebsitesDiscovered: newWebsites,
  };
}

/** Top gainers/losers by 7-day click change. */
export function computeMovers(websites: Website[]) {
  const sorted = [...websites].sort((a, b) => Number(b.clicksChange) - Number(a.clicksChange));

  const toMover = (w: Website) => ({
    websiteId: w.id,
    domain: w.domain,
    clicksChange: Number(w.clicksChange),
    clicks7d: w.clicks7d,
    clicks14d: Math.round(w.clicks7d / (1 + Number(w.clicksChange) / 100)),
    impressionsChange: Number(w.impressionsChange),
  });

  const gainers = sorted.filter((w) => Number(w.clicksChange) > 0).slice(0, 5).map(toMover);
  const losers = sorted.filter((w) => Number(w.clicksChange) < 0).reverse().slice(0, 5).map(toMover);

  return { gainers, losers };
}

/** Aggregate per-surface metrics across the whole portfolio. */
export function computeSearchSurfaces(rows: SearchSurface[]) {
  type Acc = {
    clicks7d: number;
    impressions7d: number;
    positionSum: number;
    changeSum: number;
    presenceSum: number;
    presenceCount: number;
    count: number;
  };

  const bySurface = new Map<string, Acc>();
  for (const r of rows) {
    const acc = bySurface.get(r.surface) ?? {
      clicks7d: 0,
      impressions7d: 0,
      positionSum: 0,
      changeSum: 0,
      presenceSum: 0,
      presenceCount: 0,
      count: 0,
    };
    acc.clicks7d += r.clicks7d;
    acc.impressions7d += r.impressions7d;
    acc.positionSum += Number(r.avgPosition);
    acc.changeSum += Number(r.clicksChange);
    if (r.presencePct != null) {
      acc.presenceSum += Number(r.presencePct);
      acc.presenceCount += 1;
    }
    acc.count += 1;
    bySurface.set(r.surface, acc);
  }

  return SURFACE_ORDER.filter((s) => bySurface.has(s)).map((surface) => {
    const a = bySurface.get(surface)!;
    return {
      surface,
      clicks7d: a.clicks7d,
      impressions7d: a.impressions7d,
      ctr: a.impressions7d > 0 ? (a.clicks7d / a.impressions7d) * 100 : 0,
      avgPosition: a.count > 0 ? a.positionSum / a.count : 0,
      clicksChange: a.count > 0 ? a.changeSum / a.count : 0,
      presencePct: a.presenceCount > 0 ? a.presenceSum / a.presenceCount : null,
    };
  });
}
