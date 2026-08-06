import { useMemo } from "react";
import { useParams } from "wouter";
import { useListWebsites } from "@workspace/api-client-react";

/**
 * GLOBAL RULE — asset URLs and file names.
 *
 * Every asset (website) is addressed by a readable slug derived from its
 * domain: protocol/www stripped, dots become dashes, and only a trailing
 * "-com" is dropped (keeping other TLDs so slugs stay unique):
 *   "affordablegolfcartservice.com" → "affordablegolfcartservice"
 *   "alpha.net" → "alpha-net" (distinct from "alpha.com" → "alpha")
 *
 * - Links to an asset page must use `websitePath(id, domain)` (never a raw
 *   `/websites/${id}` template) so the slug appears in the URL.
 * - Old numeric URLs keep working: route params are resolved by
 *   `useWebsiteRouteId`, which accepts either a slug or a numeric id.
 * - Downloaded files for an asset must start with the asset slug — use
 *   `assetFileName(domain, base)` to build the file name.
 */
export function websiteSlug(domain: string | null | undefined): string {
  if (!domain) return "";
  let host = domain.trim().toLowerCase();
  host = host.replace(/^https?:\/\//, "").replace(/^www\./, "");
  host = host.split("/")[0] ?? "";
  // Dots become dashes; only a trailing ".com" is dropped so different TLDs
  // (alpha.com vs alpha.net) can never collide on the same slug.
  const name = host.replace(/\.com$/, "").replace(/\./g, "-");
  return name.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Canonical path for an asset page. Falls back to the numeric id. */
export function websitePath(
  id: number,
  domain?: string | null,
  subPage?: string,
): string {
  const slug = websiteSlug(domain);
  // An all-digit slug would be mistaken for a legacy numeric id — fall back.
  const usable = slug && !/^\d+$/.test(slug) ? slug : "";
  const base = `/websites/${usable || id}`;
  return subPage ? `${base}/${subPage}` : base;
}

/** File name for asset downloads: always prefixed with the asset slug. */
export function assetFileName(
  domain: string | null | undefined,
  base: string,
  id?: number,
): string {
  const prefix = websiteSlug(domain) || (id != null ? `site-${id}` : "site");
  return `${prefix}-${base}`;
}

/**
 * Resolve the `/websites/:id` route param — which may be a numeric id (legacy
 * links) or a domain slug — to the numeric website id used by the API.
 * Returns 0 while a slug is still being resolved (safe with `enabled: !!id`).
 */
export function useWebsiteRouteId(): {
  id: number;
  isResolving: boolean;
  notFound: boolean;
} {
  const params = useParams();
  const raw = params.id ?? "";
  const isNumeric = /^\d+$/.test(raw);

  const { data: websites, isLoading, isError } = useListWebsites(undefined, {
    query: {
      enabled: !isNumeric && raw.length > 0,
      queryKey: ["/api/websites"],
    },
  });

  return useMemo(() => {
    if (isNumeric) return { id: Number(raw), isResolving: false, notFound: false };
    if (!raw) return { id: 0, isResolving: false, notFound: true };
    // Deterministic on the (theoretical) duplicate-slug edge: lowest id wins.
    const matches = (websites ?? [])
      .filter((w) => websiteSlug(w.domain) === raw)
      .sort((a, b) => a.id - b.id);
    if (matches.length > 0) return { id: matches[0].id, isResolving: false, notFound: false };
    return { id: 0, isResolving: isLoading, notFound: !isLoading || isError };
  }, [isNumeric, raw, websites, isLoading, isError]);
}
