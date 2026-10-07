import { pool } from "@workspace/db";
import { storageClient } from "./backupStorage";

export const GEO_OUTPUT_SAFETY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_WINDOW_MS = 24 * 60 * 60 * 1000;

// Protect references even in legacy, nested, or partially populated execution
// metadata, rather than relying on the download UI's current metadata shape.
export function executionReferences(value: unknown, paths = new Set<string>()): Set<string> {
  if (typeof value === "string") paths.add(value.replace(/^\/+/, ""));
  else if (Array.isArray(value)) value.forEach((v) => executionReferences(v, paths));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => executionReferences(v, paths));
  return paths;
}

export async function reconcileGeoOutputs(options: {
  dryRun?: boolean;
  safetyWindowMs?: number;
  // Existing outputs have no environment ownership marker. Never infer that a
  // development database is authoritative for a bucket shared with production.
  exclusiveStorageConfirmed?: boolean;
} = {}) {
  const dryRun = options.dryRun !== false;
  const safetyWindowMs = options.safetyWindowMs ?? GEO_OUTPUT_SAFETY_WINDOW_MS;
  if (!Number.isSafeInteger(safetyWindowMs) || safetyWindowMs < MIN_WINDOW_MS) {
    throw new Error("GEO output safety window must be at least 24 hours");
  }
  if (!dryRun && !options.exclusiveStorageConfirmed) {
    throw new Error("Deletion requires confirmation that this storage prefix belongs exclusively to this database");
  }
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/^\/+|\/+$/g, "");
  if (!base || !base.includes("/")) throw new Error("Private App Storage is not configured");
  const [bucketName, ...parts] = base.split("/");
  const prefix = `${parts.join("/")}/geo-outputs/`;
  const bucket = storageClient.bucket(bucketName);
  const cutoff = Date.now() - safetyWindowMs;
  const report = {
    dryRun, cutoff: new Date(cutoff).toISOString(), scanned: 0,
    referenced: 0, recentOrUnsafe: 0, skippedActiveRuns: false,
    candidates: [] as string[], deleted: [] as string[],
    failures: [] as { path: string; error: string }[],
  };
  // Finish listing before deleting anything. Fail closed on incomplete listings
  // or excessive inventory; bounded maintenance should not monopolize the DB.
  const files = [];
  let pageToken: string | undefined;
  do {
    const [page, next] = await bucket.getFiles({ prefix, autoPaginate: false, maxResults: 500, pageToken });
    files.push(...page);
    if (files.length > 10000) throw new Error("GEO output inventory exceeds the 10000-object reconciliation limit");
    pageToken = next?.pageToken;
  } while (pageToken);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Block persistence AND new run inserts during the reference check/delete.
    // Existing runs hold per-site advisory locks from before insert until after
    // persistence/handled cleanup. A new run acquiring its advisory lock after
    // this check cannot upload until its insert is unblocked.
    await client.query("LOCK TABLE geo_runs IN SHARE ROW EXCLUSIVE MODE");
    const active = await client.query(`SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND classid = 71823 AND objsubid = 2
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      LIMIT 1`);
    if (active.rows.length) {
      report.skippedActiveRuns = true;
      return report;
    }
    const runs = await client.query("SELECT execution FROM geo_runs");
    const references = new Set<string>();
    for (const row of runs.rows) executionReferences(row.execution, references);
    for (const file of files) {
      report.scanned++;
      const path = `${bucketName}/${file.name}`;
      if (references.has(path)) { report.referenced++; continue; }
      // Only UUID-named files written by saveGeoOutput are eligible.
      const leaf = file.name.slice(prefix.length);
      const meta = file.metadata;
      const created = Date.parse(meta.timeCreated ?? "");
      const updated = Date.parse(meta.updated ?? "");
      if (!file.name.startsWith(prefix) ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(leaf) ||
          !Number.isFinite(created) || !Number.isFinite(updated) ||
          Math.max(created, updated) >= cutoff || !meta.generation) {
        report.recentOrUnsafe++;
        continue;
      }
      report.candidates.push(path);
      if (dryRun) continue;
      try {
        // Never delete a replacement uploaded since the listing.
        await file.delete({ ifGenerationMatch: meta.generation });
        report.deleted.push(path);
      } catch (error) {
        report.failures.push({ path, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return report;
  } finally {
    // This transaction never changes DB rows. Rollback also releases the table
    // lock after read failures, active-run skips, and partial storage failures.
    try { await client.query("ROLLBACK"); } finally { client.release(); }
  }
}
