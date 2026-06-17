import { logger } from "./logger";

// ── Core Web Vitals via Google PageSpeed Insights API ────────────────────────
// PSI returns BOTH real-user field data (Chrome UX Report / CrUX) and lab data
// (Lighthouse). We prefer field data (the "real" CWV), falling back to lab.

export type CwvStatus = "good" | "needs_improvement" | "poor";
export type CwvStrategy = "mobile" | "desktop";

export type CwvMeasurement = {
  lcpMs: number;
  inpMs: number;
  cls: number;
  status: CwvStatus;
  /** Where the numbers came from: real-user field data or lab (Lighthouse). */
  source: "field" | "lab";
};

const PSI_ENDPOINT =
  "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const PSI_TIMEOUT_MS = 75_000;

function rateMetric(value: number, good: number, poor: number): CwvStatus {
  if (value <= good) return "good";
  if (value <= poor) return "needs_improvement";
  return "poor";
}

function worstStatus(...statuses: CwvStatus[]): CwvStatus {
  const rank: Record<CwvStatus, number> = {
    good: 0,
    needs_improvement: 1,
    poor: 2,
  };
  return statuses.reduce(
    (w, s) => (rank[s] > rank[w] ? s : w),
    "good" as CwvStatus,
  );
}

function statusFor(lcpMs: number, inpMs: number, cls: number): CwvStatus {
  return worstStatus(
    rateMetric(lcpMs, 2500, 4000),
    rateMetric(inpMs, 200, 500),
    rateMetric(cls, 0.1, 0.25),
  );
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

type FieldMetrics = Record<string, { percentile?: number } | undefined>;

/** Extract LCP/INP/CLS from a CrUX field-metrics block, if complete. */
function fromField(
  metrics: FieldMetrics | undefined,
): Omit<CwvMeasurement, "source"> | null {
  if (!metrics) return null;
  const lcp = num(metrics.LARGEST_CONTENTFUL_PAINT_MS?.percentile);
  const inp = num(metrics.INTERACTION_TO_NEXT_PAINT?.percentile);
  // CrUX reports CLS x100 as an integer (e.g. 10 => 0.10).
  const clsRaw = num(metrics.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile);
  if (lcp == null || inp == null || clsRaw == null) return null;
  const cls = +(clsRaw / 100).toFixed(3);
  return { lcpMs: Math.round(lcp), inpMs: Math.round(inp), cls, status: statusFor(lcp, inp, cls) };
}

type LhAudits = Record<string, { numericValue?: number } | undefined>;

/** Fall back to Lighthouse lab metrics. Lab has no INP, so TBT is the proxy. */
function fromLab(
  audits: LhAudits | undefined,
): Omit<CwvMeasurement, "source"> | null {
  if (!audits) return null;
  const lcp = num(audits["largest-contentful-paint"]?.numericValue);
  const cls = num(audits["cumulative-layout-shift"]?.numericValue);
  // Total Blocking Time is the standard lab proxy for interaction latency (INP).
  const tbt = num(audits["total-blocking-time"]?.numericValue);
  if (lcp == null || cls == null) return null;
  const inpMs = tbt == null ? 0 : Math.round(tbt);
  const clsR = +cls.toFixed(3);
  const lcpR = Math.round(lcp);
  return { lcpMs: lcpR, inpMs, cls: clsR, status: statusFor(lcpR, inpMs, clsR) };
}

/**
 * Measure Core Web Vitals for a single URL + device via PageSpeed Insights.
 * Returns null when no API key is set, the request fails, or no usable metrics
 * are available — callers must treat null as "no sample" (never fabricate).
 */
export async function measureCwv(
  url: string,
  strategy: CwvStrategy,
): Promise<CwvMeasurement | null> {
  const key = process.env.GOOGLE_PAGESPEED_API_KEY;
  if (!key) return null;

  const qs = new URLSearchParams({
    url,
    strategy,
    category: "performance",
    key,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PSI_TIMEOUT_MS);
  try {
    const res = await fetch(`${PSI_ENDPOINT}?${qs.toString()}`, {
      signal: controller.signal,
      headers: { "User-Agent": "TigonNexusBot/1.0 (Technical SEO Health)" },
    });
    if (!res.ok) {
      logger.warn(
        { url, strategy, status: res.status },
        "PageSpeed Insights request failed",
      );
      return null;
    }
    const data = (await res.json()) as {
      loadingExperience?: { metrics?: FieldMetrics };
      originLoadingExperience?: { metrics?: FieldMetrics };
      lighthouseResult?: { audits?: LhAudits };
    };

    const field =
      fromField(data.loadingExperience?.metrics) ??
      fromField(data.originLoadingExperience?.metrics);
    if (field) return { ...field, source: "field" };

    const lab = fromLab(data.lighthouseResult?.audits);
    if (lab) return { ...lab, source: "lab" };

    return null;
  } catch (err) {
    logger.warn({ url, strategy, err }, "PageSpeed Insights request errored");
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function pageSpeedConfigured(): boolean {
  return Boolean(process.env.GOOGLE_PAGESPEED_API_KEY);
}
