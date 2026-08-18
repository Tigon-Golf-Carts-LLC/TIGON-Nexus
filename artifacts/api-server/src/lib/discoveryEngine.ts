import {
  db,
  connectionsTable,
  websitesTable,
  discoveriesTable,
  syncJobsTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { decrypt } from "./crypto";
import { logger } from "./logger";
import { logDiscoveryAnnotation } from "./annotationService";
import { getValidGoogleAccessToken, GoogleTokenRefreshError, flagConnectionRefreshError } from "./googleAuth";

export interface DiscoveryResult {
  discovered: number;
  jobId: number;
  message: string;
}

function normalizeDomain(raw: string): string {
  return raw
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .replace(/\/+$/, "")
    .trim()
    .toLowerCase();
}

/**
 * Fetch the list of verified sites for a Google connection via the
 * Search Console API. Returns normalized domains. Throws on API failure
 * so the caller can record the error against the connection.
 */
async function fetchGoogleSearchConsoleSites(accessToken: string): Promise<string[]> {
  const resp = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Search Console API returned ${resp.status}`);
  }
  const data = (await resp.json()) as {
    siteEntry?: Array<{ siteUrl: string }>;
  };
  return (data.siteEntry ?? []).map((e) => normalizeDomain(e.siteUrl));
}

/**
 * Fetch Cloudflare zones for a connection using an API token.
 */
async function fetchCloudflareZones(apiToken: string): Promise<string[]> {
  const names: string[] = [];
  let page = 1;
  const perPage = 50;

  // Cloudflare paginates the zones list; walk every page so large portfolios
  // (400+ sites) are fully discovered rather than capped at the first page.
  for (;;) {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/zones?per_page=${perPage}&page=${page}`,
      { headers: { Authorization: `Bearer ${apiToken}` } },
    );
    if (!resp.ok) {
      throw new Error(`Cloudflare API returned ${resp.status}`);
    }
    const data = (await resp.json()) as {
      result?: Array<{ name: string }>;
      result_info?: { total_pages?: number };
    };
    for (const z of data.result ?? []) {
      names.push(normalizeDomain(z.name));
    }
    const totalPages = data.result_info?.total_pages ?? 1;
    if (page >= totalPages || (data.result ?? []).length === 0) break;
    page += 1;
  }

  return names;
}

async function discoverFromConnection(
  connection: typeof connectionsTable.$inferSelect,
): Promise<string[]> {
  switch (connection.platform) {
    case "google":
    case "google_search_console":
      // Google tokens expire hourly — always go through the refresh helper.
      return fetchGoogleSearchConsoleSites(
        await getValidGoogleAccessToken(connection),
      );
    case "cloudflare": {
      let accessToken: string;
      try {
        accessToken = decrypt(connection.accessTokenEncrypted);
      } catch {
        throw new Error("Stored credential could not be decrypted");
      }
      return fetchCloudflareZones(accessToken);
    }
    default:
      // Platforms without a discovery integration yet are skipped.
      return [];
  }
}

/**
 * Scan every connected account for properties that are not yet tracked as
 * websites. Newly found domains are inserted as websites tagged
 * "New — Unreviewed" and recorded in the discoveries feed.
 *
 * Connections whose tokens are invalid/expired are flagged but do not abort
 * the overall scan — the engine is resilient across the full portfolio.
 */
export async function runDiscovery(): Promise<DiscoveryResult> {
  const [job] = await db
    .insert(syncJobsTable)
    .values({ source: "auto_discovery", status: "running", startedAt: new Date() })
    .returning();

  const connections = await db.select().from(connectionsTable);

  const existing = await db.select({ domain: websitesTable.domain }).from(websitesTable);
  const known = new Set(existing.map((w) => normalizeDomain(w.domain)));

  // Domains already surfaced in the feed but not yet acted on.
  const pending = await db
    .select({ domain: discoveriesTable.domain })
    .from(discoveriesTable)
    .where(inArray(discoveriesTable.status, ["new"]));
  const pendingSet = new Set(pending.map((d) => normalizeDomain(d.domain)));

  let discovered = 0;
  let scannedConnections = 0;
  let failedConnections = 0;

  for (const connection of connections) {
    try {
      const domains = await discoverFromConnection(connection);
      scannedConnections += 1;

      for (const domain of domains) {
        if (known.has(domain) || pendingSet.has(domain)) continue;

        const [website] = await db
          .insert(websitesTable)
          .values({
            domain,
            displayName: domain,
            dataStatus: "new",
            tags: ["New — Unreviewed"],
          })
          .onConflictDoNothing()
          .returning();

        await db.insert(discoveriesTable).values({
          domain,
          source: connection.platform,
          websiteId: website?.id ?? null,
          status: "new",
          message: `Found in ${connection.accountName} (${connection.platform})`,
        });

        // Auto-annotation so the new property shows on the change-log timeline.
        await logDiscoveryAnnotation(
          website?.id ?? null,
          domain,
          connection.platform,
        );

        known.add(domain);
        pendingSet.add(domain);
        discovered += 1;
      }

      await db
        .update(connectionsTable)
        .set({ lastSynced: new Date(), status: "connected", errorMessage: null })
        .where(eq(connectionsTable.id, connection.id));
    } catch (err) {
      failedConnections += 1;
      if (err instanceof GoogleTokenRefreshError) {
        const msg =
          "Google access token expired or was revoked. Reconnect this account to resume discovery.";
        logger.warn(
          { err, connectionId: connection.id },
          "Google token refresh failed during discovery scan",
        );
        await flagConnectionRefreshError(connection.id, msg);
      } else {
        const message = err instanceof Error ? err.message : "Discovery failed";
        logger.warn({ err, connectionId: connection.id }, "Discovery scan failed for connection");
        await db
          .update(connectionsTable)
          .set({ status: "error", errorMessage: message })
          .where(eq(connectionsTable.id, connection.id));
      }
    }
  }

  await db
    .update(syncJobsTable)
    .set({
      status: "completed",
      progress: 100,
      newPropertiesFound: discovered,
      propertiesSynced: scannedConnections,
      completedAt: new Date(),
    })
    .where(eq(syncJobsTable.id, job.id));

  const message =
    connections.length === 0
      ? "No connected accounts to scan. Connect a platform first."
      : `Scanned ${scannedConnections} connection(s), ${failedConnections} failed. ${discovered} new propertie(s) discovered.`;

  logger.info({ jobId: job.id, discovered, scannedConnections, failedConnections }, "Discovery scan complete");

  return { discovered, jobId: job.id, message };
}
