import { ShieldCheck } from "lucide-react";
import { type Website } from "@workspace/api-client-react";

/**
 * Honest "Search Console health" derived purely from REAL GSC metrics — average
 * position, click-through rate, and recent clicks trend. Mirrors the server-side
 * performance score (healthService.computePerfScore). Returns null when the site
 * has no GSC signal at all, so the UI renders "—" instead of a fabricated number.
 */
export function gscHealth(w: Website): number | null {
  const clicks = w.clicks7d ?? 0;
  const imp = w.impressions7d ?? 0;
  const pos = Number(w.avgPosition7d ?? 0);
  // No clicks, no impressions, and no ranking = no Search Console signal at all.
  if (clicks <= 0 && imp <= 0 && pos <= 0) return null;

  const ctr = Number(w.ctr7d ?? 0); // stored as a fraction (e.g. 0.05)
  const change = Number(w.clicksChange ?? 0); // percent
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

  const positionScore = pos <= 0 ? 50 : clamp(100 - (pos - 1) * 5, 0, 100);
  const ctrScore = clamp(ctr * 1000, 0, 100);
  const trendScore = clamp(50 + change, 0, 100);
  return Math.round(0.4 * positionScore + 0.3 * ctrScore + 0.3 * trendScore);
}

export function healthTone(score: number): string {
  if (score >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 40) return "text-amber-600 dark:text-amber-400";
  return "text-destructive";
}

/**
 * The Health column renders two REAL signals stacked — never a fabricated score:
 *  - Cloudflare "Security Insights": threats blocked over the last 7 days (the
 *    request volume that figure is drawn from is shown on hover). Renders "—"
 *    when no Cloudflare zone is connected for the site.
 *  - Google Search Console "Health": a 0–100 score derived from real position,
 *    CTR and clicks-trend. Renders "—" when the site has no GSC signal.
 */
export function HealthCell({ site }: { site: Website }) {
  const gsc = gscHealth(site);
  const cfConnected = site.cfRequests7d != null || site.cfThreatsBlocked7d != null;
  const threats = site.cfThreatsBlocked7d ?? 0;
  const requests = site.cfRequests7d ?? 0;

  return (
    <div className="flex flex-col items-end gap-1">
      {cfConnected ? (
        <span
          className="inline-flex items-center gap-1 text-xs"
          title={`${threats.toLocaleString()} threats blocked of ${requests.toLocaleString()} requests (Cloudflare, 7d)`}
        >
          <ShieldCheck
            className={`h-3.5 w-3.5 ${
              threats > 0
                ? "text-amber-600 dark:text-amber-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          />
          <span className="font-medium">{threats.toLocaleString()}</span>
          <span className="text-muted-foreground">blocked</span>
        </span>
      ) : (
        <span
          className="inline-flex items-center gap-1 text-xs text-muted-foreground"
          title="No Cloudflare zone connected"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>—</span>
        </span>
      )}
      {gsc == null ? (
        <span className="text-xs text-muted-foreground" title="No Search Console data">
          GSC —
        </span>
      ) : (
        <span className={`text-xs font-medium ${healthTone(gsc)}`} title="Search Console health (position, CTR, trend)">
          GSC {gsc}
        </span>
      )}
    </div>
  );
}
