import { db, appSettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { encrypt, decrypt } from "./crypto";
import { logger } from "./logger";

/**
 * Global UTM naming conventions (Phase 8.5). Stored as a single encrypted JSON
 * blob in `app_settings` under UTM_SETTINGS_KEY so it reuses the existing
 * settings table rather than adding a dedicated one.
 */
export interface UtmSettings {
  /** utm_medium for every social link (default "social"). */
  medium: string;
  /** Fallback utm_campaign when a post has no campaign override. */
  defaultCampaign: string;
  /** Per-platform utm_source overrides; falls back to the platform id. */
  sourceMap: Record<string, string>;
}

export const UTM_SETTINGS_KEY = "utm_naming_convention";

export const DEFAULT_UTM_SETTINGS: UtmSettings = {
  medium: "social",
  defaultCampaign: "social_post",
  sourceMap: {
    meta: "facebook",
    x: "twitter",
    linkedin: "linkedin",
    youtube: "youtube",
  },
};

/** Lowercase, hyphen/underscore-safe slug for UTM values. */
export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "untitled"
  );
}

function normalizeSettings(raw: Partial<UtmSettings> | null | undefined): UtmSettings {
  return {
    medium: raw?.medium?.trim() || DEFAULT_UTM_SETTINGS.medium,
    defaultCampaign:
      raw?.defaultCampaign?.trim() || DEFAULT_UTM_SETTINGS.defaultCampaign,
    sourceMap: { ...DEFAULT_UTM_SETTINGS.sourceMap, ...(raw?.sourceMap ?? {}) },
  };
}

export async function getUtmSettings(): Promise<UtmSettings> {
  const row = await db.query.appSettingsTable.findFirst({
    where: eq(appSettingsTable.key, UTM_SETTINGS_KEY),
  });
  if (!row?.valueEncrypted) return { ...DEFAULT_UTM_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(decrypt(row.valueEncrypted)));
  } catch (err) {
    logger.error({ err }, "Failed to read UTM settings; using defaults");
    return { ...DEFAULT_UTM_SETTINGS };
  }
}

export async function saveUtmSettings(
  input: Partial<UtmSettings>,
  updatedByUserId: number | null,
): Promise<UtmSettings> {
  const settings = normalizeSettings(input);
  const valueEncrypted = encrypt(JSON.stringify(settings));
  const existing = await db.query.appSettingsTable.findFirst({
    where: eq(appSettingsTable.key, UTM_SETTINGS_KEY),
  });
  if (existing) {
    await db
      .update(appSettingsTable)
      .set({ valueEncrypted, updatedByUserId, updatedAt: new Date() })
      .where(eq(appSettingsTable.key, UTM_SETTINGS_KEY));
  } else {
    await db
      .insert(appSettingsTable)
      .values({ key: UTM_SETTINGS_KEY, valueEncrypted, updatedByUserId });
  }
  return settings;
}

export interface UtmContext {
  platform: string;
  postId: number;
  campaign: string | null;
  settings: UtmSettings;
}

export interface UtmParams {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
}

export function buildUtmParams(ctx: UtmContext): UtmParams {
  const { platform, postId, campaign, settings } = ctx;
  return {
    utm_source: settings.sourceMap[platform] ?? platform,
    utm_medium: settings.medium,
    utm_campaign: slugify(campaign?.trim() || settings.defaultCampaign),
    utm_content: `post_${postId}`,
  };
}

/** Default destination when a post has no explicit landing URL. */
export function defaultLandingUrl(websiteDomain: string | null): string {
  if (websiteDomain) {
    const host = websiteDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${host}/`;
  }
  return "https://tigongolfcarts.com/";
}

/** Append UTM params to a URL, overwriting any existing utm_* keys. */
export function applyUtm(url: string, params: UtmParams): string {
  let base = url.trim();
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return base;
  }
  parsed.searchParams.set("utm_source", params.utm_source);
  parsed.searchParams.set("utm_medium", params.utm_medium);
  parsed.searchParams.set("utm_campaign", params.utm_campaign);
  parsed.searchParams.set("utm_content", params.utm_content);
  return parsed.toString();
}

export function buildTaggedUrl(
  url: string,
  ctx: UtmContext,
): string {
  return applyUtm(url, buildUtmParams(ctx));
}
