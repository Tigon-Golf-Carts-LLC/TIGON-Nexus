import { describe, it, expect, vi } from "vitest";
import { collectIntegrityHistoryPages } from "./exportIntegrityHistory";

// Helpers to manufacture fake IntegrityHistoryEntry-shaped objects.
function makeEntry(id: number): { id: number; createdAt: string } {
  return { id, createdAt: new Date().toISOString() };
}

function makeEntries(
  count: number,
  startId = 1,
): { id: number; createdAt: string }[] {
  return Array.from({ length: count }, (_, i) => makeEntry(startId + i));
}

// ── 1. Multi-page export — all rows are collected ─────────────────────────────
// Total = 1 200 rows, PAGE_SIZE = 500. Three fetches:
//   page 0: 500 rows  (offset 0)
//   page 1: 500 rows  (offset 500)
//   page 2: 200 rows  (offset 1000, short page → loop ends)
describe("collectIntegrityHistoryPages — multi-page fetch collects all rows", () => {
  it("returns all 1200 rows across three pages without dropping any", async () => {
    const PAGE_SIZE = 500;
    const TOTAL = 1_200;

    const fetchPage = vi.fn(
      async ({ offset, limit }: { offset: number; limit: number }) => {
        const count = Math.min(limit, TOTAL - offset);
        return { total: TOTAL, entries: makeEntries(count, offset + 1) };
      },
    );

    const progress: number[] = [];
    const result = await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      (pct) => progress.push(pct),
    );

    expect(result).not.toBeNull();
    expect(result!.length).toBe(TOTAL);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("calls fetchPage with offset advancing by exactly the number of rows returned", async () => {
    const PAGE_SIZE = 500;
    const TOTAL = 1_200;

    const fetchPage = vi.fn(
      async ({ offset, limit }: { offset: number; limit: number }) => {
        const count = Math.min(limit, TOTAL - offset);
        return { total: TOTAL, entries: makeEntries(count, offset + 1) };
      },
    );

    await collectIntegrityHistoryPages(fetchPage, {}, PAGE_SIZE, () => {});

    const offsets = fetchPage.mock.calls.map(
      (c) => (c[0] as { offset: number }).offset,
    );
    expect(offsets).toEqual([0, 500, 1000]);
  });
});

// ── 2. Filters are forwarded on every page, not only the first ────────────────
describe("collectIntegrityHistoryPages — filters forwarded on every page", () => {
  it("spreads the caller's filters into every fetchPage call", async () => {
    const PAGE_SIZE = 3;
    const TOTAL = 7;
    const filters = {
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-06-30T23:59:59.999Z",
      outcome: "passed" as const,
    };

    const fetchPage = vi.fn(async ({ offset }: { offset: number }) => {
      const count = Math.min(PAGE_SIZE, TOTAL - offset);
      return { total: TOTAL, entries: makeEntries(count, offset + 1) };
    });

    await collectIntegrityHistoryPages(fetchPage, filters, PAGE_SIZE, () => {});

    // Every call must contain every filter key unchanged.
    for (const call of fetchPage.mock.calls) {
      const params = call[0] as typeof filters & {
        limit: number;
        offset: number;
      };
      expect(params.from).toBe(filters.from);
      expect(params.to).toBe(filters.to);
      expect(params.outcome).toBe(filters.outcome);
    }

    // Sanity: the loop ran more than once so this assertion is non-trivial.
    expect(fetchPage.mock.calls.length).toBeGreaterThan(1);
  });
});

// ── 3. Progress increments page-by-page and stays ≤ 99 until done ────────────
describe("collectIntegrityHistoryPages — progress tracking", () => {
  it("emits a progress value after each page and caps at 99 before the final return", async () => {
    const PAGE_SIZE = 500;
    const TOTAL = 1_200;

    const fetchPage = vi.fn(
      async ({ offset, limit }: { offset: number; limit: number }) => {
        const count = Math.min(limit, TOTAL - offset);
        return { total: TOTAL, entries: makeEntries(count, offset + 1) };
      },
    );

    const progress: number[] = [];
    await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      (pct) => progress.push(pct),
    );

    // One progress callback per page (3 pages).
    expect(progress.length).toBe(3);

    // Values are monotonically increasing.
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]).toBeGreaterThan(progress[i - 1]!);
    }

    // No mid-loop value exceeds 99 (100 is written by the caller AFTER this
    // helper returns; 99 is the internal ceiling for in-progress pages).
    expect(Math.max(...progress)).toBeLessThanOrEqual(99);
  });

  it("progress after page 1 (500/1200) rounds to 41", async () => {
    const PAGE_SIZE = 500;
    const TOTAL = 1_200;

    const fetchPage = vi.fn(
      async ({ offset, limit }: { offset: number; limit: number }) => {
        const count = Math.min(limit, TOTAL - offset);
        return { total: TOTAL, entries: makeEntries(count, offset + 1) };
      },
    );

    const progress: number[] = [];
    await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      (pct) => progress.push(pct),
    );

    // Page 1: 500/1200 = 41.666… → round → 42
    expect(progress[0]).toBe(42);
    // Page 2: 1000/1200 = 83.333… → round → 83
    expect(progress[1]).toBe(83);
    // Page 3: 1200/1200 = 100 → min(99, 100) = 99
    expect(progress[2]).toBe(99);
  });
});

// ── 4. Short-page early-exit ─────────────────────────────────────────────────
// The loop MUST stop as soon as a page with fewer rows than PAGE_SIZE lands,
// even when the accumulated count is still below `total`. This is critical for
// correctness when the server returns a partial last page.
describe("collectIntegrityHistoryPages — short-page early-exit", () => {
  it("stops after receiving a page shorter than PAGE_SIZE", async () => {
    const PAGE_SIZE = 500;
    // Server reports 1200 total but the second page is short (simulates a
    // race-condition shrink of the data set).
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({
        total: 1_200,
        entries: makeEntries(PAGE_SIZE, 1),
      })
      // Short page — only 3 rows; loop must break here.
      .mockResolvedValueOnce({
        total: 1_200,
        entries: makeEntries(3, PAGE_SIZE + 1),
      });

    const result = await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      () => {},
    );

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result!.length).toBe(PAGE_SIZE + 3);
  });

  it("stops immediately on the first page when it is short (single-page result)", async () => {
    const PAGE_SIZE = 500;

    const fetchPage = vi.fn().mockResolvedValueOnce({
      total: 42,
      entries: makeEntries(42, 1),
    });

    const result = await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      () => {},
    );

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(result!.length).toBe(42);
  });

  it("returns null and makes only one fetch when total is zero", async () => {
    const fetchPage = vi.fn().mockResolvedValueOnce({
      total: 0,
      entries: [],
    });

    const result = await collectIntegrityHistoryPages(
      fetchPage,
      {},
      500,
      () => {},
    );

    expect(result).toBeNull();
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
});

// ── 5. Exactly-full last page — loop must NOT over-fetch ─────────────────────
// When total is an exact multiple of PAGE_SIZE, the last page is full. The
// while condition `all.length < total` becomes false after it lands, so no
// extra fetch is made.
describe("collectIntegrityHistoryPages — exact multiple of page size", () => {
  it("does not over-fetch when total is an exact multiple of PAGE_SIZE", async () => {
    const PAGE_SIZE = 3;
    const TOTAL = 6;

    const fetchPage = vi.fn(
      async ({ offset, limit }: { offset: number; limit: number }) => {
        const count = Math.min(limit, TOTAL - offset);
        return { total: TOTAL, entries: makeEntries(count, offset + 1) };
      },
    );

    const result = await collectIntegrityHistoryPages(
      fetchPage,
      {},
      PAGE_SIZE,
      () => {},
    );

    // 6 / 3 = 2 pages exactly, last page has 3 rows (= PAGE_SIZE) but the
    // while condition exits the loop without an extra fetch.
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result!.length).toBe(TOTAL);
  });
});
