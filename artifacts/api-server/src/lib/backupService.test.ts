import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const execFileAsync = promisify(execFile);

// ── Mock the workspace DB + side-effect helpers ──────────────────────────────
// backupService looks up a backup_runs row via db.query.backupRunsTable.findFirst
// and refreshes it via db.update(...).set(...).where(...).returning(). We drive
// both through a shared hoisted state object so each test can control the row
// returned and inspect the values written back. The real Postgres work
// (pg_dump / pg_restore / psql / CREATE DATABASE) is exercised for real against
// throwaway scratch databases — only the ORM layer is faked.
const hoisted = vi.hoisted(() => ({
  state: {
    row: undefined as unknown,
    capturedSet: undefined as Record<string, unknown> | undefined,
  },
}));

vi.mock("@workspace/db", () => ({
  db: {
    query: {
      backupRunsTable: {
        findFirst: async () => hoisted.state.row,
      },
    },
    update: () => ({
      set: (vals: Record<string, unknown>) => {
        hoisted.state.capturedSet = vals;
        return {
          where: () => ({
            returning: async () => [
              { ...(hoisted.state.row as object | undefined), ...vals },
            ],
          }),
        };
      },
    }),
  },
  backupRunsTable: { id: "id", status: "status" },
}));

vi.mock("./auditLog", () => ({
  writeAuditLog: async () => {},
}));

vi.mock("./logger", () => ({
  logger: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  },
}));

import {
  getBackupFile,
  verifyBackup,
  restoreBackupCheck,
  BackupError,
} from "./backupService";

// ── Test fixtures: real scratch DBs + real pg_dump archives ──────────────────
const DATABASE_URL = process.env.DATABASE_URL!;

let tmpDir: string;
const scratchSourceDbs: string[] = [];

/** A completed backup_runs-shaped row pointing at a given dump file. */
function completedRow(id: number, filePath: string, fileName?: string) {
  return {
    id,
    status: "completed" as const,
    trigger: "manual",
    fileName: fileName ?? path.basename(filePath),
    filePath,
    sizeBytes: 0,
    tableCount: 0,
    verified: false,
    verifiedAt: null,
    errorMessage: null,
    startedAt: new Date(),
    completedAt: new Date(),
    createdByEmail: null,
  };
}

function scratchUrl(dbName: string): string {
  const url = new URL(DATABASE_URL);
  url.pathname = `/${dbName}`;
  return url.toString();
}

async function createSourceDb(dbName: string): Promise<void> {
  await execFileAsync("psql", [
    DATABASE_URL,
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `CREATE DATABASE "${dbName}"`,
  ]);
  scratchSourceDbs.push(dbName);
}

async function dropDbQuiet(dbName: string): Promise<void> {
  try {
    await execFileAsync("psql", [
      DATABASE_URL,
      "-c",
      `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`,
    ]);
  } catch {
    // best effort
  }
}

async function dbExists(dbName: string): Promise<boolean> {
  const { stdout } = await execFileAsync("psql", [
    DATABASE_URL,
    "-tA",
    "-c",
    `SELECT 1 FROM pg_database WHERE datname = '${dbName}'`,
  ]);
  return stdout.trim() === "1";
}

/**
 * Build a real custom-format pg_dump archive from a freshly-created scratch DB.
 * Pass SQL to create N data-bearing tables; an empty array yields a valid dump
 * with zero tables.
 */
async function makeDumpFixture(
  label: string,
  setupSql: string[],
): Promise<string> {
  const dbName = `tigon_src_${label}_${Date.now()}`;
  await createSourceDb(dbName);
  const url = scratchUrl(dbName);
  for (const sql of setupSql) {
    await execFileAsync("psql", [url, "-v", "ON_ERROR_STOP=1", "-c", sql]);
  }
  const filePath = path.join(tmpDir, `${label}.dump`);
  await execFileAsync("pg_dump", [
    "-Fc",
    "--no-owner",
    "--no-privileges",
    "-f",
    filePath,
    url,
  ]);
  return filePath;
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-svc-test-"));
});

afterAll(async () => {
  for (const dbName of scratchSourceDbs) {
    await dropDbQuiet(dbName);
  }
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  hoisted.state.row = undefined;
  hoisted.state.capturedSet = undefined;
});

describe("getBackupFile", () => {
  it("throws 404 when the backup row does not exist", async () => {
    hoisted.state.row = undefined;
    await expect(getBackupFile(123)).rejects.toMatchObject({
      name: "BackupError",
      status: 404,
    });
  });

  it("throws 409 when the run is not completed", async () => {
    hoisted.state.row = {
      ...completedRow(1, "/nope"),
      status: "running",
      filePath: null,
    };
    await expect(getBackupFile(1)).rejects.toMatchObject({ status: 409 });
  });

  it("throws 409 when a completed run has no file path", async () => {
    hoisted.state.row = { ...completedRow(1, "/nope"), filePath: null };
    await expect(getBackupFile(1)).rejects.toMatchObject({ status: 409 });
  });

  it("throws 410 when the dump file is missing on disk", async () => {
    hoisted.state.row = completedRow(
      1,
      path.join(tmpDir, "does-not-exist.dump"),
    );
    await expect(getBackupFile(1)).rejects.toMatchObject({ status: 410 });
  });

  it("returns filePath + fileName for a present, completed backup", async () => {
    const filePath = path.join(tmpDir, "present.dump");
    await fs.writeFile(filePath, "binary-ish");
    hoisted.state.row = completedRow(7, filePath, "nightly-7.dump");

    const result = await getBackupFile(7);
    expect(result.filePath).toBe(filePath);
    expect(result.fileName).toBe("nightly-7.dump");
  });

  it("falls back to the basename when fileName is null", async () => {
    const filePath = path.join(tmpDir, "fallback.dump");
    await fs.writeFile(filePath, "x");
    hoisted.state.row = { ...completedRow(8, filePath), fileName: null };

    const result = await getBackupFile(8);
    expect(result.fileName).toBe("fallback.dump");
  });
});

describe("verifyBackup", () => {
  let twoTableDump: string;

  beforeAll(async () => {
    twoTableDump = await makeDumpFixture("verify", [
      "CREATE TABLE alpha (id int)",
      "INSERT INTO alpha VALUES (1), (2)",
      "CREATE TABLE beta (id int)",
      "INSERT INTO beta VALUES (10)",
    ]);
  });

  it("re-reads the archive, refreshes table count, and marks verified", async () => {
    hoisted.state.row = completedRow(11, twoTableDump);

    const result = await verifyBackup(11, { userId: 1, email: "a@b.com" });

    expect(result.verified).toBe(true);
    expect(result.tableCount).toBe(2);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(() => new Date(result.verifiedAt).toISOString()).not.toThrow();

    // The DB write-back should carry the refreshed verification fields.
    expect(hoisted.state.capturedSet).toMatchObject({
      verified: true,
      tableCount: 2,
    });
    expect(hoisted.state.capturedSet?.sizeBytes).toBeGreaterThan(0);
  });

  it("throws 422 when the file is not a readable archive", async () => {
    const bogus = path.join(tmpDir, "not-an-archive.dump");
    await fs.writeFile(bogus, "this is plain text, not a pg_dump archive");
    hoisted.state.row = completedRow(12, bogus);

    await expect(
      verifyBackup(12, { userId: null, email: null }),
    ).rejects.toMatchObject({ name: "BackupError", status: 422 });
  });

  it("propagates getBackupFile errors (404 for a missing row)", async () => {
    hoisted.state.row = undefined;
    await expect(
      verifyBackup(999, { userId: null, email: null }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("restoreBackupCheck", () => {
  it("throws 500 when DATABASE_URL is not set", async () => {
    const original = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      await expect(
        restoreBackupCheck(1, { userId: null, email: null }),
      ).rejects.toMatchObject({ name: "BackupError", status: 500 });
    } finally {
      process.env.DATABASE_URL = original;
    }
  });

  it("creates a scratch DB, restores, reports ok, and drops the scratch DB", async () => {
    const emptyDump = await makeDumpFixture("restore-empty", []);
    hoisted.state.row = completedRow(21, emptyDump);

    const result = await restoreBackupCheck(21, {
      userId: 1,
      email: "a@b.com",
    });

    expect(result.ok).toBe(true);
    expect(result.mismatchCount).toBe(0);
    expect(result.scratchDb).toMatch(/^tigon_restore_check_21_/);
    // Scratch DB must be gone after a successful run.
    expect(await dbExists(result.scratchDb)).toBe(false);
  });

  it("drops the scratch DB even when the comparison fails", async () => {
    // The dump contains a table that does NOT exist in the live DB, so the
    // live-side row count query fails after the scratch DB is created and
    // restored — exercising the catch/finally cleanup path.
    const orphanDump = await makeDumpFixture("restore-orphan", [
      "CREATE TABLE restore_check_orphan_tbl (id int)",
      "INSERT INTO restore_check_orphan_tbl VALUES (1), (2)",
    ]);
    hoisted.state.row = completedRow(22, orphanDump);

    const result = await restoreBackupCheck(22, {
      userId: null,
      email: null,
    });

    expect(result.ok).toBe(false);
    expect(result.scratchDb).toMatch(/^tigon_restore_check_22_/);
    // Even though the run failed, the scratch DB must have been dropped.
    expect(await dbExists(result.scratchDb)).toBe(false);
  });

  it("propagates getBackupFile errors (404 for a missing row)", async () => {
    hoisted.state.row = undefined;
    await expect(
      restoreBackupCheck(999, { userId: null, email: null }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
