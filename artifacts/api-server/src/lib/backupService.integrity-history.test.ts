import { describe, it, expect, beforeEach, vi } from "vitest";

// This suite locks the contract of getIntegrityHistory — the full, searchable
// integrity-check trail. It pins three things that are easy to regress silently:
//   1. The outcome filter -> (ran, integrityOk) tri-state mapping:
//        skipped      -> ran = false
//        passed       -> ran = true  AND integrityOk = true
//        failed       -> ran = true  AND integrityOk = false
//        inconclusive -> ran = true  AND integrityOk IS NULL
//      In particular `inconclusive` and `skipped` BOTH have integrityOk = null
//      and must never bleed into each other (only `ran` separates them).
//   2. from/to date bounds are INCLUSIVE (gte / lte).
//   3. Unfiltered results come back newest-first.
//
// Only the ORM layer and drizzle helpers are faked: the drizzle helpers build
// descriptive condition objects, and the db mock interprets them to filter +
// sort an in-memory set of seeded integrity_check_runs rows. The real
// getIntegrityHistory query-building logic runs unchanged.

type Row = Record<string, unknown>;
type Cond =
  | { op: "and"; conds: Cond[] }
  | { op: "eq"; col: string; val: unknown }
  | { op: "gte"; col: string; val: unknown }
  | { op: "lte"; col: string; val: unknown }
  | { op: "isNull"; col: string }
  | { op: "desc"; col: string };

const hoisted = vi.hoisted(() => ({
  TBL: { integrityCheckRuns: { _t: "integrity_check_runs" } },
  // Column tokens: the drizzle mock receives these as `col`.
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
  // Unused by getIntegrityHistory but imported at module scope.
  inArray: (col: string, vals: unknown[]) => ({ op: "inArray", col, vals }),
  isNotNull: (col: string) => ({ op: "isNotNull", col }),
  count: () => ({ op: "count" }),
}));

vi.mock("@workspace/db", () => ({
  db: {
    select: (sel?: Record<string, { op?: string }>) => ({
      from: () => {
        let current = [...hoisted.state.rows];
        let lim: number | null = null;
        let off = 0;
        const isCount = sel?.value?.op === "count";
        const builder: Record<string, unknown> = {
          where(cond?: Cond) {
            current = current.filter((r) => matches(r, cond));
            return builder;
          },
          orderBy(cond?: Cond) {
            if (cond?.op === "desc") {
              current = [...current].sort(
                (a, b) => asTime(b[cond.col]) - asTime(a[cond.col]),
              );
            }
            return builder;
          },
          $dynamic() {
            return builder;
          },
          limit(n: number) {
            lim = n;
            return builder;
          },
          offset(n: number) {
            off = n;
            return builder;
          },
          then(
            resolve: (v: Row[]) => unknown,
            reject?: (e: unknown) => unknown,
          ) {
            if (isCount) {
              return Promise.resolve([{ value: current.length }]).then(
                resolve,
                reject,
              );
            }
            const page =
              lim != null ? current.slice(off, off + lim) : current.slice(off);
            return Promise.resolve(page).then(resolve, reject);
          },
        };
        return builder;
      },
    }),
  },
  integrityCheckRunsTable: hoisted.COL,
  backupRunsTable: {},
  appSettingsTable: {},
}));

vi.mock("./auditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("./alertService", () => ({ createAlert: async () => undefined }));
vi.mock("./logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

import { getIntegrityHistory } from "./backupService";

// ── Seed data: 8 rows across 8 distinct days covering all four outcomes ───────
// Two rows per outcome so each filter is proven to return more than one row and
// in newest-first order.
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

function makeRow(
  id: number,
  createdAt: Date,
  ran: boolean,
  integrityOk: boolean | null,
): Row {
  return {
    id,
    backupId: ran ? id + 100 : null,
    ran,
    integrityOk,
    alerted: integrityOk === false,
    triggeredBy: id % 2 === 0 ? "schedule" : "manual",
    message: `row ${id}`,
    createdAt,
  };
}

// id : date       : outcome
//  1 : 2026-06-01 : passed       (ran T, ok T)
//  2 : 2026-06-02 : failed       (ran T, ok F)
//  3 : 2026-06-03 : inconclusive (ran T, ok null)
//  4 : 2026-06-04 : skipped      (ran F, ok null)
//  5 : 2026-06-05 : passed
//  6 : 2026-06-06 : failed
//  7 : 2026-06-07 : inconclusive
//  8 : 2026-06-08 : skipped
function seed(): Row[] {
  return [
    makeRow(1, D("2026-06-01"), true, true),
    makeRow(2, D("2026-06-02"), true, false),
    makeRow(3, D("2026-06-03"), true, null),
    makeRow(4, D("2026-06-04"), false, null),
    makeRow(5, D("2026-06-05"), true, true),
    makeRow(6, D("2026-06-06"), true, false),
    makeRow(7, D("2026-06-07"), true, null),
    makeRow(8, D("2026-06-08"), false, null),
  ];
}

const ids = (r: { entries: { id: number }[] }) => r.entries.map((e) => e.id);

beforeEach(() => {
  hoisted.state.rows = seed();
});

describe("getIntegrityHistory — unfiltered", () => {
  it("returns every row newest-first with a matching total", async () => {
    const result = await getIntegrityHistory();
    expect(result.total).toBe(8);
    expect(ids(result)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    // createdAt is serialized to an ISO string.
    expect(result.entries[0].createdAt).toBe("2026-06-08T00:00:00.000Z");
  });
});

describe("getIntegrityHistory — outcome filter / tri-state mapping", () => {
  it("passed -> ran AND integrityOk = true", async () => {
    const result = await getIntegrityHistory({ outcome: "passed" });
    expect(ids(result)).toEqual([5, 1]);
    expect(result.total).toBe(2);
    expect(result.entries.every((e) => e.ran && e.integrityOk === true)).toBe(
      true,
    );
  });

  it("failed -> ran AND integrityOk = false", async () => {
    const result = await getIntegrityHistory({ outcome: "failed" });
    expect(ids(result)).toEqual([6, 2]);
    expect(result.entries.every((e) => e.ran && e.integrityOk === false)).toBe(
      true,
    );
  });

  it("inconclusive -> ran AND integrityOk IS NULL (never skipped rows)", async () => {
    const result = await getIntegrityHistory({ outcome: "inconclusive" });
    expect(ids(result)).toEqual([7, 3]);
    expect(
      result.entries.every((e) => e.ran && e.integrityOk === null),
    ).toBe(true);
  });

  it("skipped -> ran = false (never inconclusive rows)", async () => {
    const result = await getIntegrityHistory({ outcome: "skipped" });
    expect(ids(result)).toEqual([8, 4]);
    expect(result.entries.every((e) => e.ran === false)).toBe(true);
  });

  it("keeps inconclusive and skipped disjoint despite both having null integrityOk", async () => {
    const inconclusive = await getIntegrityHistory({ outcome: "inconclusive" });
    const skipped = await getIntegrityHistory({ outcome: "skipped" });
    const overlap = ids(inconclusive).filter((id) => ids(skipped).includes(id));
    expect(overlap).toEqual([]);
  });
});

describe("getIntegrityHistory — date-range bounds (inclusive)", () => {
  it("from is inclusive of the boundary date", async () => {
    const result = await getIntegrityHistory({ from: D("2026-06-05") });
    // 5,6,7,8 — boundary row 5 included.
    expect(ids(result)).toEqual([8, 7, 6, 5]);
  });

  it("to is inclusive of the boundary date", async () => {
    const result = await getIntegrityHistory({ to: D("2026-06-04") });
    // 1,2,3,4 — boundary row 4 included.
    expect(ids(result)).toEqual([4, 3, 2, 1]);
  });

  it("from + to select the closed interval", async () => {
    const result = await getIntegrityHistory({
      from: D("2026-06-03"),
      to: D("2026-06-06"),
    });
    expect(ids(result)).toEqual([6, 5, 4, 3]);
  });

  it("an empty interval returns nothing", async () => {
    const result = await getIntegrityHistory({
      from: D("2026-07-01"),
      to: D("2026-07-31"),
    });
    expect(result.total).toBe(0);
    expect(result.entries).toEqual([]);
  });
});

describe("getIntegrityHistory — outcome + date-range combined", () => {
  it("applies outcome and bounds together", async () => {
    const result = await getIntegrityHistory({
      outcome: "passed",
      from: D("2026-06-02"),
      to: D("2026-06-06"),
    });
    // Only passed rows in range: id 5 (id 1 is before the window).
    expect(ids(result)).toEqual([5]);
  });
});
