import {
  db,
  websitesTable,
  syncJobsTable,
  discoveriesTable,
} from "@workspace/db";

export interface ResetSampleDataResult {
  deletedWebsites: number;
  deletedSyncJobs: number;
  deletedDiscoveries: number;
}

/**
 * Wipe all website data and the demo/seed artifacts derived from it.
 *
 * Deleting websites cascades (FK onDelete: "cascade" | "set null") to every
 * per-site series table (daily metrics, breakdowns, top queries, SERP, technical,
 * paid, reviews, AI visibility, annotations, merchant, youtube, alerts, etc.).
 * Sync jobs and discoveries are not website-FK cascade rows, so they are cleared
 * explicitly to leave a genuinely clean slate.
 *
 * Connections, platform credentials, users, and app settings are intentionally
 * preserved — this clears fabricated/seed *data*, not the account's configuration.
 */
export async function resetSampleData(): Promise<ResetSampleDataResult> {
  const deletedWebsites = await db.delete(websitesTable).returning({
    id: websitesTable.id,
  });
  const deletedSyncJobs = await db.delete(syncJobsTable).returning({
    id: syncJobsTable.id,
  });
  const deletedDiscoveries = await db.delete(discoveriesTable).returning({
    id: discoveriesTable.id,
  });

  return {
    deletedWebsites: deletedWebsites.length,
    deletedSyncJobs: deletedSyncJobs.length,
    deletedDiscoveries: deletedDiscoveries.length,
  };
}
