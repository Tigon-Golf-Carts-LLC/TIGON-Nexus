/**
 * Logic for the "/assets" hint that explains why an asset is still "new"
 * after a full sync.
 *
 * The sync-jobs table is shared by many runs (technical crawler, SERP
 * tracker, AI visibility, single-source syncs, unwired Bing/Yandex jobs).
 * Only a SUCCESSFULLY COMPLETED portfolio run (source "all") pulls every
 * wired connected data source (Search Console, Analytics, Cloudflare), so
 * only those runs are evidence that no source matched the asset's domain.
 */

export interface SyncJobLike {
  source: string;
  status: string;
  completedAt?: string | null;
}

export interface WebsiteLike {
  dataStatus: string;
  createdAt: string;
}

/**
 * Epoch millis of the most recent successfully completed full-portfolio sync
 * run, or null if none has ever finished successfully.
 */
export function lastFullSyncCompletedAt(jobs: SyncJobLike[]): number | null {
  let latest: number | null = null;
  for (const j of jobs) {
    if (j.source !== "all" || j.status !== "completed" || !j.completedAt) continue;
    const t = new Date(j.completedAt).getTime();
    if (Number.isFinite(t) && (latest == null || t > latest)) latest = t;
  }
  return latest;
}

/**
 * True when the asset is still "new" even though a full sync completed
 * successfully after the asset was added — i.e. no connected data source
 * returned data for its domain during that run.
 */
export function unmatchedAfterFullSync(
  site: WebsiteLike,
  fullSyncCompletedAt: number | null,
): boolean {
  if (site.dataStatus !== "new" || fullSyncCompletedAt == null) return false;
  const created = new Date(site.createdAt).getTime();
  return Number.isFinite(created) && fullSyncCompletedAt > created;
}
