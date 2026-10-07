import { pool } from "@workspace/db";
import { reconcileGeoOutputs } from "../lib/geoOutputReconciliation";

// One-shot maintenance job; dry-run by default, suitable for an external
// scheduler. Do not automatically enable deletion on deploy.
try {
  const args = process.argv.slice(2);
  const allowed = new Set(["--dry-run", "--delete", "--confirm-exclusive-storage"]);
  if (args.some((arg) => !allowed.has(arg)) || (args.includes("--dry-run") && args.includes("--delete"))) {
    throw new Error("Usage: geo:reconcile [--dry-run | --delete --confirm-exclusive-storage]");
  }
  const report = await reconcileGeoOutputs({
    dryRun: !args.includes("--delete"),
    exclusiveStorageConfirmed: args.includes("--confirm-exclusive-storage"),
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.failures.length || report.skippedActiveRuns) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
