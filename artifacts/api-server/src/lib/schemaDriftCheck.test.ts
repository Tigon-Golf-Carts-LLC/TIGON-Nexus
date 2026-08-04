import { describe, it, expect } from "vitest";
import { collectExpectedSchema, diffSchema } from "./schemaDriftCheck";

describe("collectExpectedSchema", () => {
  it("discovers backup tables and their physical column names from the Drizzle schema", () => {
    const expected = collectExpectedSchema();

    const backupRuns = expected.get("backup_runs");
    expect(backupRuns).toBeDefined();
    // The exact columns that were historically missing from the live DB.
    for (const col of [
      "storage_path",
      "integrity_checked_at",
      "integrity_ok",
      "integrity_message",
    ]) {
      expect(backupRuns!.has(col)).toBe(true);
    }

    const integrityRuns = expected.get("integrity_check_runs");
    expect(integrityRuns).toBeDefined();
    expect(integrityRuns!.has("backup_id")).toBe(true);

    // Should discover the whole schema, not just backups.
    expect(expected.size).toBeGreaterThan(10);
  });
});

describe("diffSchema", () => {
  const expected = new Map<string, Set<string>>([
    ["backup_runs", new Set(["id", "status", "storage_path", "integrity_ok"])],
    ["integrity_check_runs", new Set(["id", "backup_id"])],
  ]);

  it("passes when the live DB has everything (extras are ignored)", () => {
    const actual = new Map<string, Set<string>>([
      [
        "backup_runs",
        new Set(["id", "status", "storage_path", "integrity_ok", "legacy_col"]),
      ],
      ["integrity_check_runs", new Set(["id", "backup_id"])],
      ["some_db_only_table", new Set(["id"])],
    ]);
    const report = diffSchema(expected, actual);
    expect(report.ok).toBe(true);
    expect(report.missingTables).toEqual([]);
    expect(report.missingColumns).toEqual({});
    expect(report.checkedTables).toBe(2);
  });

  it("flags missing columns on an existing table", () => {
    const actual = new Map<string, Set<string>>([
      ["backup_runs", new Set(["id", "status"])],
      ["integrity_check_runs", new Set(["id", "backup_id"])],
    ]);
    const report = diffSchema(expected, actual);
    expect(report.ok).toBe(false);
    expect(report.missingColumns).toEqual({
      backup_runs: ["integrity_ok", "storage_path"],
    });
    expect(report.missingTables).toEqual([]);
  });

  it("flags a table that does not exist in the live DB at all", () => {
    const actual = new Map<string, Set<string>>([
      ["backup_runs", new Set(["id", "status", "storage_path", "integrity_ok"])],
    ]);
    const report = diffSchema(expected, actual);
    expect(report.ok).toBe(false);
    expect(report.missingTables).toEqual(["integrity_check_runs"]);
  });
});
