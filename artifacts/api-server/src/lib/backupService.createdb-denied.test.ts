import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// This suite isolates the "CREATE DATABASE is not permitted" branch of
// restoreBackupCheck. Unlike backupService.test.ts (which runs real pg tooling),
// here we mock node:child_process so the very first shell call — CREATE DATABASE
// — fails with a permission error. The service must NOT throw; it must return a
// structured { ok: false } result, and because the scratch DB was never created
// it must NOT attempt a DROP.
const hoisted = vi.hoisted(() => ({
  state: {
    row: undefined as unknown,
    // Records every execFile invocation as [file, ...args] for assertions.
    calls: [] as string[][],
  },
}));

vi.mock("node:child_process", () => ({
  execFile: (
    file: string,
    args: unknown,
    options: unknown,
    callback: unknown,
  ) => {
    const cb = (typeof options === "function" ? options : callback) as (
      err: Error | null,
      stdout?: string,
      stderr?: string,
    ) => void;
    hoisted.state.calls.push([
      file,
      ...(Array.isArray(args) ? (args as string[]) : []),
    ]);
    // Simulate a Postgres role without CREATEDB privilege.
    process.nextTick(() =>
      cb(
        Object.assign(
          new Error('permission denied to create database "scratch"'),
          { code: 1 },
        ),
      ),
    );
    return {};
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
      set: () => ({
        where: () => ({ returning: async () => [hoisted.state.row] }),
      }),
    }),
  },
  backupRunsTable: { id: "id", status: "status" },
}));

vi.mock("./auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("./logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

import { restoreBackupCheck } from "./backupService";

let tmpDir: string;
let dumpPath: string;

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-denied-test-"));
  // getBackupFile only checks the file exists on disk; content is irrelevant
  // because CREATE DATABASE fails before the archive is ever read.
  dumpPath = path.join(tmpDir, "any.dump");
  await fs.writeFile(dumpPath, "placeholder");
});

afterAll(async () => {
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  hoisted.state.calls = [];
  hoisted.state.row = {
    id: 31,
    status: "completed",
    trigger: "manual",
    fileName: "any.dump",
    filePath: dumpPath,
    sizeBytes: 10,
    tableCount: 0,
    verified: true,
    verifiedAt: new Date(),
    errorMessage: null,
    startedAt: new Date(),
    completedAt: new Date(),
    createdByEmail: null,
  };
});

describe("restoreBackupCheck when CREATE DATABASE is denied", () => {
  it("returns ok:false instead of throwing", async () => {
    const result = await restoreBackupCheck(31, { userId: 1, email: "a@b.com" });

    expect(result.ok).toBe(false);
    expect(result.id).toBe(31);
    expect(result.tables).toEqual([]);
    expect(result.mismatchCount).toBe(0);
    expect(result.message).toMatch(/could not run in this environment/i);
    expect(result.message).toMatch(/permission denied/i);
  });

  it("does not attempt to drop a scratch DB that was never created", async () => {
    await restoreBackupCheck(31, { userId: 1, email: "a@b.com" });

    const createCalls = hoisted.state.calls.filter((c) =>
      c.some((a) => typeof a === "string" && a.startsWith("CREATE DATABASE")),
    );
    const dropCalls = hoisted.state.calls.filter((c) =>
      c.some((a) => typeof a === "string" && a.includes("DROP DATABASE")),
    );

    expect(createCalls.length).toBe(1);
    expect(dropCalls.length).toBe(0);
  });
});
