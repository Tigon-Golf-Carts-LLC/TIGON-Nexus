import { logger } from "./logger";

// ── DataForSEO SERP client ───────────────────────────────────────────────────
// Real Google rankings for Share of Voice. We use the Google Organic "Live
// Advanced" endpoint, which returns a full SERP (organic results + SERP
// features) in a single synchronous request. Auth is HTTP Basic with the
// account's API login + password.
//
// Credentials live in env (never logged): DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD.
// Every function degrades gracefully — on a missing credential, HTTP error, or
// unparseable payload it returns null and NEVER throws or fabricates data.

const ENDPOINT = "https://api.dataforseo.com/v3/serp/google/organic/live/advanced";
const REQUEST_TIMEOUT_MS = 60_000;

// United States, nationwide. DataForSEO location codes:
// 2840 = United States; "en" = English. Locality can be expressed in the
// keyword itself (e.g. "golf carts phoenix") until per-site geo is added.
const DEFAULT_LOCATION_CODE = 2840;
const DEFAULT_LANGUAGE_CODE = "en";
const DEFAULT_DEPTH = 100; // how deep into the SERP to read organic positions

export const SERP_FEATURE_KEYS = [
  "ai_overview",
  "featured_snippet",
  "image_pack",
  "shopping",
  "local_pack",
] as const;
export type SerpFeatureKey = (typeof SERP_FEATURE_KEYS)[number];

export type SerpLookup = {
  /** normalized domain -> best (lowest) organic position found on the SERP */
  positions: Map<string, number>;
  /** feature -> owning domain (null when the feature is absent from the SERP) */
  features: Record<SerpFeatureKey, string | null>;
  /** actual USD cost DataForSEO billed for this task (authoritative for reports) */
  costUsd: number;
};

export function dataForSeoConfigured(): boolean {
  return Boolean(
    process.env.DATAFORSEO_LOGIN?.trim() && process.env.DATAFORSEO_PASSWORD?.trim(),
  );
}

function authHeader(): string | null {
  const login = process.env.DATAFORSEO_LOGIN?.trim();
  const password = process.env.DATAFORSEO_PASSWORD?.trim();
  if (!login || !password) return null;
  return "Basic " + Buffer.from(`${login}:${password}`).toString("base64");
}

/** Normalize a domain for comparison: lowercase, strip protocol/path/leading www. */
export function normalizeDomain(input: string): string {
  let s = input.trim().toLowerCase();
  s = s.replace(/^https?:\/\//, "");
  s = s.split("/")[0];
  s = s.replace(/^www\./, "");
  return s;
}

type SerpItem = {
  type?: string;
  rank_group?: number;
  rank_absolute?: number;
  domain?: string;
  url?: string;
  items?: SerpItem[];
  references?: { domain?: string; url?: string }[];
};

/** Pull the first usable owner domain out of a SERP-feature block. */
function ownerFromFeature(item: SerpItem): string | null {
  if (item.domain) return normalizeDomain(item.domain);
  const nested = item.items?.find((i) => i.domain)?.domain;
  if (nested) return normalizeDomain(nested);
  const ref = item.references?.find((r) => r.domain)?.domain;
  if (ref) return normalizeDomain(ref);
  return null;
}

/** Map a DataForSEO SERP item `type` to our internal feature key. */
function featureKeyFor(type: string | undefined): SerpFeatureKey | null {
  switch (type) {
    case "ai_overview":
      return "ai_overview";
    case "featured_snippet":
      return "featured_snippet";
    case "images":
    case "image_pack":
      return "image_pack";
    case "shopping":
    case "google_shopping":
    case "popular_products":
      return "shopping";
    case "local_pack":
    case "map":
      return "local_pack";
    default:
      return null;
  }
}

/**
 * Fetch a live Google SERP for one keyword and reduce it to organic positions
 * by domain + SERP-feature ownership. Returns null on any failure (caller must
 * treat null as "no sample" and never fabricate).
 */
export async function fetchSerp(
  keyword: string,
  opts?: { locationCode?: number; languageCode?: string; device?: "desktop" | "mobile" },
): Promise<SerpLookup | null> {
  const auth = authHeader();
  if (!auth) return null;

  const body = [
    {
      keyword,
      location_code: opts?.locationCode ?? DEFAULT_LOCATION_CODE,
      language_code: opts?.languageCode ?? DEFAULT_LANGUAGE_CODE,
      device: opts?.device ?? "desktop",
      depth: DEFAULT_DEPTH,
    },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      logger.warn({ keyword, status: res.status }, "DataForSEO request failed");
      return null;
    }
    const data = (await res.json()) as {
      status_code?: number;
      cost?: number;
      tasks?: {
        status_code?: number;
        status_message?: string;
        cost?: number;
        result?: { items?: SerpItem[] }[] | null;
      }[];
    };

    const task = data.tasks?.[0];
    // DataForSEO uses 20000 for a fully successful task.
    if (!task || (task.status_code != null && task.status_code !== 20000)) {
      logger.warn(
        { keyword, taskStatus: task?.status_code, message: task?.status_message },
        "DataForSEO task did not complete",
      );
      return null;
    }
    // Authoritative billed cost for this task (fall back to the response total).
    const costUsd = Number(task.cost ?? data.cost ?? 0) || 0;
    const items = task.result?.[0]?.items;
    if (!items || items.length === 0) {
      // Valid response but no SERP items — treat as "no sample" (still billed).
      return { positions: new Map(), features: emptyFeatures(), costUsd };
    }

    const positions = new Map<string, number>();
    const features = emptyFeatures();

    for (const item of items) {
      if (item.type === "organic" && item.domain) {
        const dom = normalizeDomain(item.domain);
        const pos = item.rank_group ?? item.rank_absolute;
        if (typeof pos === "number" && Number.isFinite(pos)) {
          const prev = positions.get(dom);
          if (prev == null || pos < prev) positions.set(dom, pos);
        }
        continue;
      }
      const fk = featureKeyFor(item.type);
      if (fk && features[fk] == null) {
        features[fk] = ownerFromFeature(item);
      }
    }

    return { positions, features, costUsd };
  } catch (err) {
    logger.warn({ keyword, err }, "DataForSEO request errored");
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function emptyFeatures(): Record<SerpFeatureKey, string | null> {
  return {
    ai_overview: null,
    featured_snippet: null,
    image_pack: null,
    shopping: null,
    local_pack: null,
  };
}

// ── DataForSEO Labs "Ranked Keywords" client ─────────────────────────────────
// Discovers EVERY keyword a domain ranks for organically, independent of any
// keyword the user has chosen to track. This is a different, separately
// billed endpoint from the live SERP client above ($0.01/task + $0.0001 per
// keyword returned). Only ever called from an explicit, cost-confirmed user
// action — never on a schedule or as a side effect of an unrelated request.
const RANKED_KEYWORDS_ENDPOINT =
  "https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live";

export type RankedKeyword = {
  keyword: string;
  position: number | null;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  url: string | null;
};

export type RankedKeywordsResult = {
  keywords: RankedKeyword[];
  costUsd: number;
};

type RankedKeywordsApiItem = {
  keyword_data?: {
    keyword?: string;
    keyword_info?: { search_volume?: number | null; cpc?: number | null; competition?: number | null };
  };
  ranked_serp_element?: {
    serp_item?: { rank_group?: number | null; rank_absolute?: number | null; url?: string | null };
  };
};

/**
 * Fetch up to `limit` organic keywords a domain ranks for, sorted by
 * DataForSEO's default relevance ordering. Returns null on any failure
 * (missing credentials, HTTP error, unparseable payload) — caller must treat
 * null as "discovery failed" and never fabricate results.
 */
export async function fetchRankedKeywords(
  domain: string,
  limit: number,
  opts?: { locationCode?: number; languageCode?: string },
): Promise<RankedKeywordsResult | null> {
  const auth = authHeader();
  if (!auth) return null;

  const body = [
    {
      target: normalizeDomain(domain),
      location_code: opts?.locationCode ?? DEFAULT_LOCATION_CODE,
      language_code: opts?.languageCode ?? DEFAULT_LANGUAGE_CODE,
      limit,
      order_by: ["keyword_data.keyword_info.search_volume,desc"],
      filters: [["ranked_serp_element.serp_item.rank_group", "<=", 100]],
    },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(RANKED_KEYWORDS_ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      logger.warn({ domain, status: res.status }, "DataForSEO Labs request failed");
      return null;
    }
    const data = (await res.json()) as {
      cost?: number;
      tasks?: {
        status_code?: number;
        status_message?: string;
        cost?: number;
        result?: { items?: RankedKeywordsApiItem[] }[] | null;
      }[];
    };

    const task = data.tasks?.[0];
    if (!task || (task.status_code != null && task.status_code !== 20000)) {
      logger.warn(
        { domain, taskStatus: task?.status_code, message: task?.status_message },
        "DataForSEO Labs task did not complete",
      );
      return null;
    }
    const costUsd = Number(task.cost ?? data.cost ?? 0) || 0;
    const items = task.result?.[0]?.items ?? [];

    const keywords: RankedKeyword[] = items
      .map((item) => {
        const kw = item.keyword_data?.keyword;
        if (!kw) return null;
        const info = item.keyword_data?.keyword_info;
        const serpItem = item.ranked_serp_element?.serp_item;
        return {
          keyword: kw,
          position: serpItem?.rank_group ?? serpItem?.rank_absolute ?? null,
          searchVolume: info?.search_volume ?? null,
          cpc: info?.cpc ?? null,
          competition: info?.competition ?? null,
          url: serpItem?.url ?? null,
        } satisfies RankedKeyword;
      })
      .filter((k): k is RankedKeyword => k !== null);

    return { keywords, costUsd };
  } catch (err) {
    logger.warn({ domain, err }, "DataForSEO Labs request errored");
    return null;
  } finally {
    clearTimeout(timer);
  }
}
