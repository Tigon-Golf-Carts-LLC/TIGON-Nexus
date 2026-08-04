import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import * as dbModule from "@workspace/db";
import { db } from "@workspace/db";
import { logger } from "./logger";

export interface SchemaDriftReport {
  ok: boolean;
  missingTables: string[];
  /** table -> columns that exist in the Drizzle schema but not in the live DB */
  missingColumns: Record<string, string[]>;
  checkedTables: number;
}

/**
 * Collect every Drizzle pgTable exported from @workspace/db and map it to the
 * set of physical column names the schema expects.
 */
export function collectExpectedSchema(
  schemaModule: Record<string, unknown> = dbModule as Record<string, unknown>,
): Map<string, Set<string>> {
  const expected = new Map<string, Set<string>>();
  for (const value of Object.values(schemaModule)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value as PgTable);
    const cols = new Set<string>();
    for (const column of config.columns) {
      cols.add(column.name);
    }
    expected.set(config.name, cols);
  }
  return expected;
}

/**
 * Pure comparison: expected Drizzle tables/columns vs what actually exists in
 * the live database. Only flags *missing* (additive drift) — extra columns or
 * tables in the DB are ignored, since they can't break the application.
 */
export function diffSchema(
  expected: Map<string, Set<string>>,
  actual: Map<string, Set<string>>,
): SchemaDriftReport {
  const missingTables: string[] = [];
  const missingColumns: Record<string, string[]> = {};

  for (const [table, cols] of expected) {
    const live = actual.get(table);
    if (!live) {
      missingTables.push(table);
      continue;
    }
    const missing = [...cols].filter((c) => !live.has(c)).sort();
    if (missing.length > 0) missingColumns[table] = missing;
  }
  missingTables.sort();

  return {
    ok: missingTables.length === 0 && Object.keys(missingColumns).length === 0,
    missingTables,
    missingColumns,
    checkedTables: expected.size,
  };
}

async function fetchLiveSchema(): Promise<Map<string, Set<string>>> {
  const result = await db.execute(sql`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `);
  const rows = result.rows as { table_name: string; column_name: string }[];
  const actual = new Map<string, Set<string>>();
  for (const row of rows) {
    let cols = actual.get(row.table_name);
    if (!cols) {
      cols = new Set<string>();
      actual.set(row.table_name, cols);
    }
    cols.add(row.column_name);
  }
  return actual;
}

/**
 * Compare the canonical Drizzle schema against the live database and return a
 * drift report. Used by the startup check (loud log warning) so that a table
 * or column that exists in code but not in the DB — the exact failure mode
 * that silently broke backup_runs / integrity_check_runs — is caught
 * immediately instead of surfacing as null writes or runtime crashes later.
 */
export async function checkSchemaDrift(): Promise<SchemaDriftReport> {
  const expected = collectExpectedSchema();
  const actual = await fetchLiveSchema();
  return diffSchema(expected, actual);
}

/** Startup entry point: run the drift check and log the outcome loudly. */
export async function runStartupSchemaDriftCheck(): Promise<void> {
  const report = await checkSchemaDrift();
  if (report.ok) {
    logger.info(
      { checkedTables: report.checkedTables },
      "Schema drift check passed: live DB matches Drizzle schema",
    );
    return;
  }
  logger.error(
    {
      missingTables: report.missingTables,
      missingColumns: report.missingColumns,
      checkedTables: report.checkedTables,
    },
    "SCHEMA DRIFT DETECTED: the Drizzle schema expects tables/columns that do NOT exist in the live database. " +
      "Writes to these will silently drop data or crash. Run `drizzle-kit push` (db:push) to sync the database.",
  );
}
