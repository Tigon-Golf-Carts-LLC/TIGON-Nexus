import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";

// Integration-style tests for GET /backups/integrity-history/export.
//
// The real `streamIntegrityHistoryCsv` runs un-mocked so batching, CSV
// formatting, filtering, and the offset/limit loop are all exercised.  The DB
// layer is replaced with an in-memory store that interprets the same drizzle
// condition objects the real service builds, giving us full end-to-end
// coverage without a live Postgres instance.

// ── Auth stubs ────────────────────────────────────────────────────────────────

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
  requireAdmin: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));

// ── In-memory DB + drizzle mock ───────────────────────────────────────────────
//
// We mirror the same pattern used by backupService.integrity-history.test.ts:
// drizzle helpers return simple condition objects; the mock `db` interprets
// them against an in-memory row array so the real service logic runs unchanged.

type Row = Record<string, unknown>;

type Cond =
  | { op: "and"; conds: Cond[] }
  | { op: "eq"; col: string; val: unknown }
  | { op: "gte"; col: string; val: unknown }
  | { op: "lte"; col: string; val: unknown }
  | { op: "isNull"; col: string }
  | { op: "desc"; col: string };

const hoisted = vi.hoisted(() => ({
  // Column tokens mirroring the real schema — the condition objects use these
  // as both drizzle column references AND JS object keys on our Row type.
  COL: {
    id: "id",
    backupId: "backupId",
    ran: "ran",
    integrityOk: "integrityOk",
    alerted: "alerted",
    triggeredBy: "triggeredBy",
    message: "message",
    createdAt: "createdAt",
  },
  state: { rows: [] as Row[] },
}));

function asTime(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  return Number(v);
}

function matches(row: Row, cond?: Cond): boolean {
  if (!cond) return true;
  switch (cond.op) {
    case "and":
      return cond.conds.every((c) => matches(row, c));
    case "eq":
      return row[cond.col] === cond.val;
    case "gte":
      return asTime(row[cond.col]) >= asTime(cond.val);
    case "lte":
      return asTime(row[cond.col]) <= asTime(cond.val);
    case "isNull":
      return row[cond.col] === null || row[cond.col] === undefined;
    default:
      return true;
  }
}

vi.mock("drizzle-orm", () => ({
  and: (...conds: (Cond | undefined)[]) => ({
    op: "and",
    conds: conds.filter(Boolean) as Cond[],
  }),
  eq: (col: string, val: unknown) => ({ op: "eq", col, val }),
  gte: (col: string, val: unknown) => ({ op: "gte", col, val }),
  lte: (col: string, val: unknown) => ({ op: "lte", col, val }),
  isNull: (col: string) => ({ op: "isNull", col }),
  desc: (col: string) => ({ op: "desc", col }),
  count: () => ({ op: "count" }),
  inArray: (col: string, vals: unknown[]) => ({ op: "inArray", col, vals }),
}));

vi.mock("@workspace/db", () => {
  const buildSelectChain = () => {
    // Each chain is independent — capture where/orderBy/limit/offset lazily
    // and apply them together when the chain is awaited (thenable).
    let _where: Cond | undefined;
    let _orderCol: string | undefined;
    let _limit: number | null = null;
    let _offset = 0;

    const chain: Record<string, unknown> = {
      from: (_table: unknown) => chain,
      where(cond?: Cond) {
        _where = cond;
        return chain;
      },
      orderBy(cond?: Cond) {
        if (cond && "col" in cond) _orderCol = cond.col;
        return chain;
      },
      limit(n: number) {
        _limit = n;
        return chain;
      },
      offset(n: number) {
        _offset = n;
        return chain;
      },
      // Support $dynamic() pattern used by getIntegrityHistory (not called by
      // the streaming export, but imported at module scope via the router).
      $dynamic() {
        return chain;
      },
      then(
        resolve: (v: Row[]) => unknown,
        reject?: (e: unknown) => unknown,
      ) {
        let result = [...hoisted.state.rows];
        if (_where) result = result.filter((r) => matches(r, _where));
        if (_orderCol) {
          const col = _orderCol;
          result.sort((a, b) => asTime(b[col]) - asTime(a[col]));
        }
        result = result.slice(
          _offset,
          _limit != null ? _offset + _limit : undefined,
        );
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return chain;
  };

  return {
    db: {
      select: (_fields?: unknown) => ({ from: (_table: unknown) => buildSelectChain() }),
      insert: () => ({ values: () => ({ returning: async () => [] }) }),
      update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
      delete: () => ({ where: async () => {} }),
      query: {
        appSettingsTable: { findFirst: async () => undefined },
        backupRunsTable: { findFirst: async () => undefined },
      },
    },
    integrityCheckRunsTable: hoisted.COL,
    backupRunsTable: {},
    appSettingsTable: {},
  };
});

// ── Service-dependency stubs ──────────────────────────────────────────────────
// These are imported at module scope by backupService.ts but not called by
// streamIntegrityHistoryCsv — stubbed to prevent I/O side-effects.

vi.mock("../lib/logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("../lib/alertService", () => ({ createAlert: async () => undefined }));

// ── Import the real router AFTER all mocks are registered ────────────────────
// streamIntegrityHistoryCsv is NOT mocked — it runs for real against the
// in-memory DB above.

import archiveRouter from "./archive";

// ── Row factory + seeding helpers ─────────────────────────────────────────────

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

function makeRow(
  id: number,
  createdAt: Date,
  ran: boolean,
  integrityOk: boolean | null,
): Row {
  return {
    id,
    backupId: ran ? id + 1000 : null,
    ran,
    integrityOk,
    alerted: integrityOk === false,
    triggeredBy: "schedule",
    message: `Row ${id}`,
    createdAt,
  };
}

function seedRows(rows: Row[]) {
  hoisted.state.rows = rows;
}

// ── Server lifecycle ──────────────────────────────────────────────────────────

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

async function startServer(): Promise<string> {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: Record<string, () => void> }).log = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    };
    next();
  });
  app.use(archiveRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  hoisted.state.rows = [];
  baseUrl = await startServer();
});

afterEach(
  async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  },
);

// ── Helpers ───────────────────────────────────────────────────────────────────

async function fetchCsv(params = ""): Promise<{ res: Response; lines: string[] }> {
  const url = `${baseUrl}/backups/integrity-history/export${params ? `?${params}` : ""}`;
  const res = await fetch(url);
  const text = await res.text();
  const lines = text.split("\r\n").filter((l) => l.length > 0);
  return { res, lines };
}

// ── HTTP header tests ─────────────────────────────────────────────────────────

describe("GET /backups/integrity-history/export — headers", () => {
  it("returns 200 with Content-Type text/csv", async () => {
    const { res } = await fetchCsv();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
  });

  it("sets Content-Disposition: attachment", async () => {
    const { res } = await fetchCsv();
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(/attachment/);
  });

  it("filename contains integrity-check-history", async () => {
    const { res } = await fetchCsv();
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(/integrity-check-history/);
  });
});

// ── CSV structure + large-dataset completeness ────────────────────────────────

describe("GET /backups/integrity-history/export — CSV completeness", () => {
  it("returns only the header row when there are no integrity-check rows", async () => {
    const { lines } = await fetchCsv();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe("When,Trigger,Outcome,Backup,Alerted,Detail");
  });

  it("returns N + 1 lines (header + data) for 1200 seeded rows", async () => {
    const rows: Row[] = [];
    for (let i = 1; i <= 1200; i++) {
      rows.push(makeRow(i, new Date(Date.UTC(2026, 0, 1) + i * 60_000), true, true));
    }
    seedRows(rows);

    const { lines } = await fetchCsv();
    // Exact count: 1 header + 1200 data rows
    expect(lines).toHaveLength(1201);
    expect(lines[0]).toBe("When,Trigger,Outcome,Backup,Alerted,Detail");
  });

  it("data rows contain ISO timestamp, trigger, outcome, backup ref, alerted flag, and message", async () => {
    seedRows([makeRow(1, D("2026-06-15"), true, true)]);

    const { lines } = await fetchCsv();
    expect(lines).toHaveLength(2);
    // Row must have 6 comma-separated fields (some fields may be quoted)
    const dataLine = lines[1]!;
    expect(dataLine).toMatch(/2026-06-15T00:00:00\.000Z/); // When
    expect(dataLine).toMatch(/schedule/);                   // Trigger
    expect(dataLine).toMatch(/Passed/);                     // Outcome
    expect(dataLine).toMatch(/#1001/);                      // Backup ref
    expect(dataLine).toMatch(/no/);                         // Alerted
    expect(dataLine).toMatch(/Row 1/);                      // Detail
  });

  it("maps (ran=true, integrityOk=false) to Outcome 'Failed'", async () => {
    seedRows([makeRow(1, D("2026-06-01"), true, false)]);
    const { lines } = await fetchCsv();
    expect(lines[1]).toMatch(/Failed/);
    expect(lines[1]).toMatch(/yes/); // alerted=true when failed
  });

  it("maps (ran=true, integrityOk=null) to Outcome 'Inconclusive'", async () => {
    seedRows([makeRow(1, D("2026-06-01"), true, null)]);
    const { lines } = await fetchCsv();
    expect(lines[1]).toMatch(/Inconclusive/);
  });

  it("maps (ran=false, integrityOk=null) to Outcome 'Skipped'", async () => {
    seedRows([makeRow(1, D("2026-06-01"), false, null)]);
    const { lines } = await fetchCsv();
    expect(lines[1]).toMatch(/Skipped/);
  });

  it("delivers all rows even when total exceeds the 500-row batch size", async () => {
    // The generator fetches in batches of 500; seed 1100 to force 3 DB trips.
    const rows: Row[] = [];
    for (let i = 1; i <= 1100; i++) {
      rows.push(makeRow(i, new Date(Date.UTC(2026, 0, 1) + i * 60_000), true, true));
    }
    seedRows(rows);

    const { lines } = await fetchCsv();
    expect(lines).toHaveLength(1101);
  });
});

// ── Filter narrowing (real WHERE logic exercised against the mock DB) ──────────

describe("GET /backups/integrity-history/export — outcome filter", () => {
  // Seed 2 rows of each outcome — 8 rows total
  const SEED: Row[] = [
    makeRow(1, D("2026-06-01"), true, true),   // passed
    makeRow(2, D("2026-06-02"), true, false),  // failed
    makeRow(3, D("2026-06-03"), true, null),   // inconclusive
    makeRow(4, D("2026-06-04"), false, null),  // skipped
    makeRow(5, D("2026-06-05"), true, true),   // passed
    makeRow(6, D("2026-06-06"), true, false),  // failed
    makeRow(7, D("2026-06-07"), true, null),   // inconclusive
    makeRow(8, D("2026-06-08"), false, null),  // skipped
  ];

  beforeEach(() => seedRows(SEED));

  it("no filter — returns all 8 rows", async () => {
    const { lines } = await fetchCsv();
    expect(lines).toHaveLength(9); // 1 header + 8 data
  });

  it("outcome=passed — returns only the 2 passed rows", async () => {
    const { lines } = await fetchCsv("outcome=passed");
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) expect(l).toMatch(/Passed/);
  });

  it("outcome=failed — returns only the 2 failed rows", async () => {
    const { lines } = await fetchCsv("outcome=failed");
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) expect(l).toMatch(/Failed/);
  });

  it("outcome=inconclusive — returns only the 2 inconclusive rows", async () => {
    const { lines } = await fetchCsv("outcome=inconclusive");
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) expect(l).toMatch(/Inconclusive/);
  });

  it("outcome=skipped — returns only the 2 skipped rows", async () => {
    const { lines } = await fetchCsv("outcome=skipped");
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) expect(l).toMatch(/Skipped/);
  });

  it("outcome=bogus — rejected with 400 before the generator runs", async () => {
    const res = await fetch(
      `${baseUrl}/backups/integrity-history/export?outcome=bogus`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Invalid outcome/);
  });
});

describe("GET /backups/integrity-history/export — date-range filter", () => {
  // Spread 6 passed rows across 6 days
  const SEED: Row[] = [
    makeRow(1, D("2026-06-01"), true, true),
    makeRow(2, D("2026-06-02"), true, true),
    makeRow(3, D("2026-06-03"), true, true),
    makeRow(4, D("2026-06-04"), true, true),
    makeRow(5, D("2026-06-05"), true, true),
    makeRow(6, D("2026-06-06"), true, true),
  ];

  beforeEach(() => seedRows(SEED));

  it("from filters out rows before the boundary (inclusive)", async () => {
    const { lines } = await fetchCsv("from=2026-06-04");
    // rows 4, 5, 6
    expect(lines).toHaveLength(4);
  });

  it("to filters out rows after the boundary (inclusive)", async () => {
    const { lines } = await fetchCsv("to=2026-06-03");
    // rows 1, 2, 3
    expect(lines).toHaveLength(4);
  });

  it("from + to return only the closed interval", async () => {
    const { lines } = await fetchCsv("from=2026-06-02&to=2026-06-05");
    // rows 2, 3, 4, 5
    expect(lines).toHaveLength(5);
  });

  it("an empty date window returns only the header", async () => {
    const { lines } = await fetchCsv("from=2026-07-01&to=2026-07-31");
    expect(lines).toHaveLength(1);
  });
});

describe("GET /backups/integrity-history/export — combined filters", () => {
  const SEED: Row[] = [
    makeRow(1, D("2026-06-01"), true, true),   // passed, in range
    makeRow(2, D("2026-06-02"), true, false),  // failed, in range
    makeRow(3, D("2026-06-03"), true, true),   // passed, in range
    makeRow(4, D("2026-06-04"), true, true),   // passed, out of range
  ];

  beforeEach(() => seedRows(SEED));

  it("outcome=passed + date range returns only matching rows", async () => {
    const { lines } = await fetchCsv(
      "outcome=passed&from=2026-06-01&to=2026-06-03",
    );
    // rows 1 and 3 (passed + in range)
    expect(lines).toHaveLength(3);
    for (const l of lines.slice(1)) expect(l).toMatch(/Passed/);
  });
});

// ── Client disconnect (real generator, real DB mock) ─────────────────────────

describe("GET /backups/integrity-history/export — client disconnect", () => {
  it("handles a mid-stream disconnect without hanging or crashing", async () => {
    // Seed enough rows to span multiple batches so the generator is mid-flight.
    const rows: Row[] = [];
    for (let i = 1; i <= 600; i++) {
      rows.push(makeRow(i, new Date(Date.UTC(2026, 0, 1) + i * 60_000), true, true));
    }
    seedRows(rows);

    const { port } = server.address() as AddressInfo;

    await new Promise<void>((resolve) => {
      const req = http.get(
        { hostname: "127.0.0.1", port, path: "/backups/integrity-history/export" },
        (res) => {
          // Destroy the socket as soon as the first body chunk arrives.
          res.once("data", () => req.destroy());
          res.on("error", () => resolve());
          res.on("close", () => resolve());
        },
      );
      req.on("error", () => resolve());
      req.on("close", () => resolve());
      setTimeout(() => { req.destroy(); resolve(); }, 2_000);
    });

    // Give the server a moment to process the disconnect.
    await new Promise<void>((r) => setTimeout(r, 150));

    // Confirm the server is still responsive after the disconnect.
    const { lines } = await fetchCsv();
    expect(lines[0]).toBe("When,Trigger,Outcome,Backup,Alerted,Detail");
  }, 5_000);
});
