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

// ── Shared hoisted state ─────────────────────────────────────────────────────
// Two of the surfaces under test only touch the ORM layer:
//   - getBackupFile / verifyBackup look up a single row via findFirst and refresh
//     it via update(...).set(...).where(...).returning(); driven by `state.row`
//     and inspected via `state.capturedSet`.
//   - runBackup / getBackupOverview need a real(ish) table: insert(), select()
//     with where/orderBy/limit, and delete() (prune). Those run against an
//     in-memory `store`. The actual Postgres work (pg_dump / pg_restore / psql /
//     CREATE DATABASE) is exercised for real against throwaway scratch DBs — only
//     the ORM layer is faked.
// We also redirect BACKUP_DIR to a temp dir BEFORE the service module loads, so a
// real runBackup writes its .dump there instead of into the repo.
const hoisted = vi.hoisted(() => {
  process.env.BACKUP_DIR = `/tmp/tigon-backup-run-test-${process.pid}-${Date.now()}`;
  // Keep tests off the real object-storage bucket.
  process.env.BACKUP_OBJECT_STORAGE = "off";
  return {
    store: { rows: [] as Record<string, unknown>[], nextId: 1 },
    state: {
      row: undefined as unknown,
      capturedSet: undefined as Record<string, unknown> | undefined,
    },
    audit: vi.fn(async () => {}),
  };
});

vi.mock("drizzle-orm", () => ({
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  desc: (col: unknown) => ({ op: "desc", col }),
  inArray: (col: unknown, vals: unknown[]) => ({ op: "inArray", col, vals }),
  and: (...conds: unknown[]) => ({ op: "and", conds }),
  gte: (col: unknown, val: unknown) => ({ op: "gte", col, val }),
  lte: (col: unknown, val: unknown) => ({ op: "lte", col, val }),
  isNull: (col: unknown) => ({ op: "isNull", col }),
  isNotNull: (col: unknown) => ({ op: "isNotNull", col }),
  count: () => ({ op: "count" }),
}));

vi.mock("@workspace/db", () => {
  type Cond = { op: string; col: string; val?: unknown; vals?: unknown[] };
  type Row = Record<string, unknown>;

  const applyWhere = (rows: Row[], cond?: Cond): Row[] => {
    if (!cond) return rows;
    if (cond.op === "eq") return rows.filter((r) => r[cond.col] === cond.val);
    return rows;
  };
  const applyOrder = (rows: Row[], cond?: Cond): Row[] => {
    if (cond?.op === "desc") {
      const col = cond.col;
      return [...rows].sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        const at = av instanceof Date ? av.getTime() : ((av as number) ?? 0);
        const bt = bv instanceof Date ? bv.getTime() : ((bv as number) ?? 0);
        return bt - at;
      });
    }
    return rows;
  };
  const makeSelect = () => {
    let current = [...hoisted.store.rows];
    const builder = {
      where(cond: Cond) {
        current = applyWhere(current, cond);
        return builder;
      },
      orderBy(cond: Cond) {
        current = applyOrder(current, cond);
        return builder;
      },
      limit(n: number) {
        return Promise.resolve(current.slice(0, n));
      },
      then(onF: (v: Row[]) => unknown, onR?: (e: unknown) => unknown) {
        return Promise.resolve(current).then(onF, onR);
      },
    };
    return builder;
  };
  // getBackupOverview also reads the integrity-check history table; these
  // tests only exercise backup_runs, so that table is always empty here.
  const integrityCheckRunsTable = { id: "id", createdAt: "createdAt" };
  const makeEmptySelect = () => {
    const builder = {
      where: () => builder,
      orderBy: () => builder,
      limit: (n: number) => Promise.resolve([]),
      then: (onF: (v: Row[]) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve([]).then(onF, onR),
    };
    return builder;
  };

  return {
    db: {
      query: {
        backupRunsTable: {
          findFirst: async () => hoisted.state.row,
        },
      },
      insert: () => ({
        values: (vals: Row) => ({
          returning: async () => {
            const row: Row = {
              id: hoisted.store.nextId++,
              status: "running",
              sizeBytes: null,
              tableCount: null,
              verified: false,
              verifiedAt: null,
              errorMessage: null,
              startedAt: new Date(),
              completedAt: null,
              ...vals,
            };
            hoisted.store.rows.push(row);
            return [row];
          },
        }),
      }),
      update: () => ({
        set: (vals: Row) => {
          hoisted.state.capturedSet = vals;
          return {
            where: (cond: Cond) => ({
              returning: async () => {
                // Single-row mode (getBackupFile / verifyBackup tests).
                if (hoisted.state.row !== undefined) {
                  return [{ ...(hoisted.state.row as object), ...vals }];
                }
                // Store mode (runBackup) — locate by eq(id, …).
                const id = cond?.val;
                const idx = hoisted.store.rows.findIndex((r) => r.id === id);
                if (idx >= 0) {
                  hoisted.store.rows[idx] = {
                    ...hoisted.store.rows[idx],
                    ...vals,
                  };
                  return [hoisted.store.rows[idx]];
                }
                return [{ ...vals }];
              },
            }),
          };
        },
      }),
      delete: () => ({
        where: (cond: Cond) => {
          if (cond?.op === "inArray") {
            const ids = new Set(cond.vals);
            hoisted.store.rows = hoisted.store.rows.filter(
              (r) => !ids.has(r.id),
            );
          }
          return Promise.resolve();
        },
      }),
      select: () => ({
        from: (tbl: unknown) =>
          tbl === integrityCheckRunsTable ? makeEmptySelect() : makeSelect(),
      }),
    },
    backupRunsTable: {
      id: "id",
      status: "status",
      startedAt: "startedAt",
      storagePath: "storagePath",
    },
    integrityCheckRunsTable,
    appSettingsTable: { key: "key" },
  };
});

vi.mock("./auditLog", () => ({
  writeAuditLog: hoisted.audit,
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
  runBackup,
  getBackupOverview,
  BACKUP_DIR,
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

/** Push a completed backup_runs-shaped row directly into the in-memory store. */
function pushStoreRow(row: Record<string, unknown>): void {
  hoisted.store.rows.push(row);
  if (typeof row.id === "number" && row.id >= hoisted.store.nextId) {
    hoisted.store.nextId = row.id + 1;
  }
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
  // Clean up any real dumps runBackup wrote into the redirected BACKUP_DIR.
  await fs.rm(BACKUP_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  hoisted.state.row = undefined;
  hoisted.state.capturedSet = undefined;
  hoisted.store.rows = [];
  hoisted.store.nextId = 1;
  hoisted.audit.mockClear();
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

describe("runBackup", () => {
  it("produces a verified, completed row with a real .dump file and an audit entry", async () => {
    const result = await runBackup({
      trigger: "manual",
      actorUserId: 1,
      actorEmail: "ops@tigongolfcarts.com",
    });

    expect(result.status).toBe("completed");
    expect(result.verified).toBe(true);
    expect(result.verifiedAt).toBeTruthy();
    expect(result.completedAt).toBeTruthy();
    expect(typeof result.tableCount).toBe("number");
    expect(result.tableCount).toBeGreaterThanOrEqual(0);
    expect(result.sizeBytes ?? 0).toBeGreaterThan(0);

    // A real archive must exist on disk where the row points.
    expect(result.filePath).toBeTruthy();
    await expect(fs.access(result.filePath!)).resolves.toBeUndefined();

    // The dump must be a readable custom-format pg_dump archive.
    await expect(
      execFileAsync("pg_restore", ["-l", result.filePath!]),
    ).resolves.toBeTruthy();

    // A completion audit entry is written.
    expect(hoisted.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "backup.completed",
        entityType: "backup",
      }),
    );
  });

  it("records a failed row (and never throws) when DATABASE_URL is missing", async () => {
    const original = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const result = await runBackup({ trigger: "schedule" });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/DATABASE_URL/);
      expect(result.completedAt).toBeTruthy();
      expect(result.verified).toBe(false);

      // A failure audit entry is written.
      expect(hoisted.audit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "backup.failed",
          entityType: "backup",
        }),
      );
    } finally {
      process.env.DATABASE_URL = original;
    }
  });

  it("prunes completed backups past the retention limit", async () => {
    // Seed 15 old completed rows (ids 1..15, oldest first); the real backup we
    // run becomes the newest, pushing the total to 16. Retention keeps the 14
    // most recent, so the two oldest (ids 1 and 2) must be deleted.
    for (let i = 1; i <= 15; i++) {
      pushStoreRow({
        id: i,
        status: "completed",
        trigger: "seed",
        fileName: `old-${i}.dump`,
        // filePath null → prune skips fs.unlink for these synthetic rows.
        filePath: null,
        sizeBytes: 10,
        tableCount: 1,
        verified: true,
        verifiedAt: new Date(2020, 0, i),
        errorMessage: null,
        startedAt: new Date(2020, 0, i),
        completedAt: new Date(2020, 0, i),
        createdByEmail: null,
      });
    }

    const result = await runBackup({ trigger: "schedule" });
    expect(result.status).toBe("completed");

    const completed = hoisted.store.rows.filter(
      (r) => r.status === "completed",
    );
    expect(completed).toHaveLength(14);

    const remainingIds = new Set(completed.map((r) => r.id));
    expect(remainingIds.has(1)).toBe(false);
    expect(remainingIds.has(2)).toBe(false);
    // The freshly-created backup survives pruning.
    expect(remainingIds.has(result.id)).toBe(true);
  });
});

describe("getBackupOverview", () => {
  it("computes totals and last timestamps from completed runs only", async () => {
    const completedOld = {
      id: 1,
      status: "completed",
      trigger: "schedule",
      fileName: "a.dump",
      filePath: "/x/a.dump",
      sizeBytes: 100,
      tableCount: 5,
      verified: true,
      verifiedAt: new Date("2026-01-01T01:00:00Z"),
      errorMessage: null,
      startedAt: new Date("2026-01-01T00:00:00Z"),
      completedAt: new Date("2026-01-01T00:30:00Z"),
      createdByEmail: null,
    };
    const failedNewer = {
      id: 2,
      status: "failed",
      trigger: "manual",
      fileName: null,
      filePath: null,
      sizeBytes: null,
      tableCount: null,
      verified: false,
      verifiedAt: null,
      errorMessage: "boom",
      startedAt: new Date("2026-01-02T00:00:00Z"),
      completedAt: new Date("2026-01-02T00:01:00Z"),
      createdByEmail: null,
    };
    const completedNewest = {
      id: 3,
      status: "completed",
      trigger: "schedule",
      fileName: "c.dump",
      filePath: "/x/c.dump",
      sizeBytes: 200,
      tableCount: 6,
      verified: true,
      verifiedAt: new Date("2026-01-03T02:00:00Z"),
      errorMessage: null,
      startedAt: new Date("2026-01-03T00:00:00Z"),
      completedAt: new Date("2026-01-03T00:45:00Z"),
      createdByEmail: null,
    };
    pushStoreRow(completedOld);
    pushStoreRow(failedNewer);
    pushStoreRow(completedNewest);

    const overview = await getBackupOverview();

    // Totals exclude the failed run.
    expect(overview.totalBackups).toBe(2);
    expect(overview.totalSizeBytes).toBe(300);

    // Last timestamps come from the most-recent COMPLETED run (id 3),
    // not the newer failed run (id 2).
    expect(overview.lastBackupAt).toBe(
      completedNewest.completedAt.toISOString(),
    );
    expect(overview.lastVerifiedAt).toBe(
      completedNewest.verifiedAt.toISOString(),
    );

    // All runs (including the failed one) appear, newest first.
    expect(overview.runs).toHaveLength(3);
    expect(overview.runs[0]!.id).toBe(3);

    expect(overview.schedule).toBeTruthy();
    expect(overview.backupDir).toBe(BACKUP_DIR);
  });

  it("returns null timestamps and zero totals when there are no completed runs", async () => {
    pushStoreRow({
      id: 9,
      status: "failed",
      trigger: "manual",
      fileName: null,
      filePath: null,
      sizeBytes: null,
      tableCount: null,
      verified: false,
      verifiedAt: null,
      errorMessage: "nope",
      startedAt: new Date("2026-02-01T00:00:00Z"),
      completedAt: new Date("2026-02-01T00:01:00Z"),
      createdByEmail: null,
    });

    const overview = await getBackupOverview();

    expect(overview.totalBackups).toBe(0);
    expect(overview.totalSizeBytes).toBe(0);
    expect(overview.lastBackupAt).toBeNull();
    expect(overview.lastVerifiedAt).toBeNull();
    expect(overview.runs).toHaveLength(1);
  });

  it("respects the limit argument", async () => {
    for (let i = 1; i <= 5; i++) {
      pushStoreRow({
        id: i,
        status: "completed",
        trigger: "schedule",
        fileName: `r-${i}.dump`,
        filePath: `/x/r-${i}.dump`,
        sizeBytes: 1,
        tableCount: 1,
        verified: true,
        verifiedAt: new Date(2026, 0, i),
        errorMessage: null,
        startedAt: new Date(2026, 0, i),
        completedAt: new Date(2026, 0, i),
        createdByEmail: null,
      });
    }

    const overview = await getBackupOverview(2);
    expect(overview.runs).toHaveLength(2);
    // Newest first: ids 5 then 4.
    expect(overview.runs.map((r) => r.id)).toEqual([5, 4]);
  });
});
