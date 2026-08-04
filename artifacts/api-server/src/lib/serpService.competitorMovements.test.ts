/**
 * Unit tests for getCompetitorMovements — boundary cases around gained-keyword
 * counts when SERP history has gaps or only a single snapshot.
 *
 * The database is fully mocked so these run without a live Postgres instance.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Shared mock state — must be hoisted so the vi.mock factory can close over it
// ---------------------------------------------------------------------------
const mockState = vi.hoisted(() => ({
  website: null as { id: number; domain: string } | null,
  keywords: [] as { id: number; keyword: string }[],
  competitors: [] as { domain: string; label: string | null }[],
  snapshots: [] as {
    snapshotDate: string;
    keywordId: number;
    entityDomain: string;
    position: number | null;
  }[],
}));

// ---------------------------------------------------------------------------
// Mock @workspace/db
// The select() chain resolves to different data depending on which table was
// last passed to from(). Because all selects are awaited sequentially in the
// function, tracking "lastTable" through the shared closure is safe.
// ---------------------------------------------------------------------------
vi.mock("@workspace/db", () => {
  let lastTable: string | null = null;

  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    chain["from"] = (table: { __mockId?: string }) => {
      lastTable = table?.__mockId ?? null;
      return chain;
    };
    chain["where"] = () => chain;
    chain["orderBy"] = () => {
      if (lastTable === "keywords") return Promise.resolve(mockState.keywords);
      if (lastTable === "competitors") return Promise.resolve(mockState.competitors);
      if (lastTable === "snapshots") return Promise.resolve(mockState.snapshots);
      return Promise.resolve([]);
    };
    chain["limit"] = () => chain;
    chain["groupBy"] = () => chain;
    return chain;
  };

  return {
    db: {
      query: {
        websitesTable: {
          findFirst: vi.fn(async () => mockState.website),
        },
      },
      select: vi.fn(() => makeChain()),
    },
    // Tables — only the properties actually used at runtime matter; the rest are
    // just identity tokens that drizzle passes around but our mock ignores.
    websitesTable: { id: "id", domain: "domain" },
    websitePriorityKeywordsTable: {
      websiteId: "websiteId",
      keyword: "keyword",
      __mockId: "keywords",
    },
    websiteCompetitorsTable: {
      websiteId: "websiteId",
      domain: "domain",
      __mockId: "competitors",
    },
    websiteSerpConfigTable: { websiteId: "websiteId" },
    websitePagesTable: { websiteId: "websiteId" },
    serpRankSnapshotsTable: {
      websiteId: "websiteId",
      snapshotDate: "snapshotDate",
      __mockId: "snapshots",
    },
    serpFeatureOwnershipTable: { websiteId: "websiteId", snapshotDate: "snapshotDate" },
    serpRunsTable: { websiteId: "websiteId" },
    competitorRankedKeywordsTable: {},
    competitorKeywordDiscoveryRunsTable: {},
    syncJobsTable: {},
  };
});

// Mock drizzle-orm operators — they're passed to the mocked where/orderBy which
// ignore their arguments, so any truthy return value is fine.
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(() => ({})),
  and: vi.fn(() => ({})),
  asc: vi.fn(() => ({})),
  desc: vi.fn(() => ({})),
  inArray: vi.fn(() => ({})),
  sql: Object.assign(vi.fn(() => ({})), { raw: vi.fn(() => ({})) }),
}));

// Side-effect imports that serpService pulls in but getCompetitorMovements
// does not actually call — mock them to prevent real network/fs access.
vi.mock("./auditLog", () => ({ writeAuditLog: vi.fn() }));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("./dataForSeo", () => ({
  dataForSeoConfigured: vi.fn(() => false),
  fetchSerp: vi.fn(),
  normalizeDomain: vi.fn((d: string) => d),
  fetchRankedKeywords: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Now import the function under test (after all mocks are registered)
// ---------------------------------------------------------------------------
import { getCompetitorMovements } from "./serpService";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const WEBSITE = { id: 1, domain: "us.example.com" } as const;
const KW1 = { id: 10, keyword: "blue widgets" } as const;
const KW2 = { id: 11, keyword: "red widgets" } as const;
const COMP = "competitor.com";

/** Snapshot row factory */
function snap(
  date: string,
  kwId: number,
  domain: string,
  position: number | null,
) {
  return { snapshotDate: date, keywordId: kwId, entityDomain: domain, position };
}

// Two dates separated by 8 days so the "week" period picks dates[0] as fromDate.
const DATE_FROM = "2024-01-01";
const DATE_TO = "2024-01-09";

beforeEach(() => {
  mockState.website = { ...WEBSITE };
  mockState.keywords = [];
  mockState.competitors = [];
  mockState.snapshots = [];
});

// ---------------------------------------------------------------------------
// Test cases
// ---------------------------------------------------------------------------

describe("getCompetitorMovements — single-snapshot boundary", () => {
  it("returns keywordsGained 0 and gainedMovements [] without throwing when there is only one snapshot date", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      // Only one distinct date
      snap("2024-01-01", KW1.id, WEBSITE.domain, 5),
      snap("2024-01-01", KW1.id, COMP, 3),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.hasHistory).toBe(false);
    expect(result!.keywordsGained).toBe(0);
    expect(result!.gainedMovements).toEqual([]);
    // Lost keywords also zero
    expect(result!.keywordsLost).toBe(0);
    expect(result!.movements).toEqual([]);
  });

  it("returns keywordsGained 0 and gainedMovements [] without throwing when there are no snapshots at all", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [];
    mockState.snapshots = [];

    const result = await getCompetitorMovements(1, "month");

    expect(result).not.toBeNull();
    expect(result!.hasHistory).toBe(false);
    expect(result!.keywordsGained).toBe(0);
    expect(result!.gainedMovements).toEqual([]);
    expect(result!.fromDate).toBeNull();
    expect(result!.toDate).toBeNull();
  });
});

describe("getCompetitorMovements — hasHistory with two or more snapshot dates", () => {
  it("reports hasHistory true with the correct from/to dates when two snapshot dates exist", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 5),
      snap(DATE_FROM, KW1.id, COMP, 8),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 5),
      snap(DATE_TO, KW1.id, COMP, 8),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.hasHistory).toBe(true);
    expect(result!.fromDate).toBe(DATE_FROM);
    expect(result!.toDate).toBe(DATE_TO);
  });

  it("reports hasHistory true when more than two snapshot dates exist", async () => {
    const DATE_MID = "2024-01-05";
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 5),
      snap(DATE_MID, KW1.id, WEBSITE.domain, 6),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 4),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.hasHistory).toBe(true);
  });
});

describe("getCompetitorMovements — position improvement without overtaking a competitor", () => {
  it("includes the keyword in gainedMovements with null overtook fields when our rank improved but no competitor was previously ahead", async () => {
    mockState.keywords = [{ ...KW1 }];
    // Competitor was always behind us, so there is nobody to "overtake"
    mockState.competitors = [{ domain: COMP, label: "Competitor" }];
    mockState.snapshots = [
      // FROM snapshot — us at 8, competitor at 12 (behind us)
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 8),
      snap(DATE_FROM, KW1.id, COMP, 12),
      // TO snapshot — us improved to 4, competitor at 10 (still behind us)
      snap(DATE_TO, KW1.id, WEBSITE.domain, 4),
      snap(DATE_TO, KW1.id, COMP, 10),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsGained).toBe(1);
    const gm = result!.gainedMovements[0];
    expect(gm.keyword).toBe(KW1.keyword);
    expect(gm.ourPreviousPosition).toBe(8);
    expect(gm.ourCurrentPosition).toBe(4);
    expect(gm.delta).toBe(-4); // negative = improvement
    // No competitor was ahead before, so overtook fields are null
    expect(gm.overtookDomain).toBeNull();
    expect(gm.overtookLabel).toBeNull();
    expect(gm.overtookPreviousPosition).toBeNull();
    expect(gm.overtookCurrentPosition).toBeNull();
  });
});

describe("getCompetitorMovements — position worsening is excluded from gainedMovements", () => {
  it("does not include a keyword in gainedMovements when our rank number increased (position worsened)", async () => {
    mockState.keywords = [{ ...KW1 }, { ...KW2 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      // KW1: us worsened from 3 → 9
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 3),
      snap(DATE_FROM, KW1.id, COMP, 7),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 9),
      snap(DATE_TO, KW1.id, COMP, 2),
      // KW2: us improved from 10 → 6 — to confirm that the worsened keyword is
      // the only one excluded (this one should appear in gainedMovements)
      snap(DATE_FROM, KW2.id, WEBSITE.domain, 10),
      snap(DATE_FROM, KW2.id, COMP, 15),
      snap(DATE_TO, KW2.id, WEBSITE.domain, 6),
      snap(DATE_TO, KW2.id, COMP, 12),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    const gained = result!.gainedMovements.map((g) => g.keyword);
    expect(gained).not.toContain(KW1.keyword); // worsened — excluded
    expect(gained).toContain(KW2.keyword); // improved — included
    expect(result!.keywordsGained).toBe(1);
  });
});

describe("getCompetitorMovements — position improvement where we fully pass a competitor", () => {
  it("populates overtookDomain when a competitor was ahead before but we have since passed them", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: "Rival" }];
    mockState.snapshots = [
      // FROM: competitor at 4, us at 9 (competitor was ahead)
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 9),
      snap(DATE_FROM, KW1.id, COMP, 4),
      // TO:   us at 2, competitor at 7 (we have passed them)
      snap(DATE_TO, KW1.id, WEBSITE.domain, 2),
      snap(DATE_TO, KW1.id, COMP, 7),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsGained).toBe(1);
    const gm = result!.gainedMovements[0];
    expect(gm.keyword).toBe(KW1.keyword);
    expect(gm.ourPreviousPosition).toBe(9);
    expect(gm.ourCurrentPosition).toBe(2);
    expect(gm.delta).toBe(-7); // big improvement
    expect(gm.overtookDomain).toBe(COMP);
    expect(gm.overtookLabel).toBe("Rival");
    expect(gm.overtookPreviousPosition).toBe(4);
    expect(gm.overtookCurrentPosition).toBe(7);
  });

  it("picks the highest-ranked competitor we overtook when multiple competitors qualify", async () => {
    const COMP2 = "second-rival.com";
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [
      { domain: COMP, label: "Rival A" },
      { domain: COMP2, label: "Rival B" },
    ];
    mockState.snapshots = [
      // FROM: COMP at 3, COMP2 at 6, us at 10
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 10),
      snap(DATE_FROM, KW1.id, COMP, 3),
      snap(DATE_FROM, KW1.id, COMP2, 6),
      // TO: us at 1, COMP at 5, COMP2 at 8 — we passed both
      snap(DATE_TO, KW1.id, WEBSITE.domain, 1),
      snap(DATE_TO, KW1.id, COMP, 5),
      snap(DATE_TO, KW1.id, COMP2, 8),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    const gm = result!.gainedMovements[0];
    // The highest-ranked (smallest position number) competitor that was ahead
    // before is COMP (position 3 < COMP2 position 6), so it should be chosen.
    expect(gm.overtookDomain).toBe(COMP);
    expect(gm.overtookPreviousPosition).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Lost-keyword ("movements" / keywordsLost) side
// ---------------------------------------------------------------------------

describe("getCompetitorMovements — lost keywords with a single snapshot", () => {
  it("returns keywordsLost 0 and movements [] without throwing when there is only one snapshot date", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      snap("2024-01-01", KW1.id, WEBSITE.domain, 9),
      snap("2024-01-01", KW1.id, COMP, 2),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(0);
    expect(result!.movements).toEqual([]);
    expect(result!.byCompetitor).toEqual([]);
    expect(result!.fromDate).toBe("2024-01-01");
    expect(result!.toDate).toBe("2024-01-01");
  });
});

describe("getCompetitorMovements — worsened rank without a competitor improving above us", () => {
  it("excludes the keyword when our rank worsened but no competitor improved above us", async () => {
    mockState.keywords = [{ ...KW1 }, { ...KW2 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      // KW1: we worsened 3 → 9; competitor improved 12 → 10 but is still BELOW us
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 3),
      snap(DATE_FROM, KW1.id, COMP, 12),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 9),
      snap(DATE_TO, KW1.id, COMP, 10),
      // KW2: we worsened 4 → 8; competitor is above us (2) but did NOT improve (2 → 2)
      snap(DATE_FROM, KW2.id, WEBSITE.domain, 4),
      snap(DATE_FROM, KW2.id, COMP, 2),
      snap(DATE_TO, KW2.id, WEBSITE.domain, 8),
      snap(DATE_TO, KW2.id, COMP, 2),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(0);
    expect(result!.movements).toEqual([]);
    expect(result!.byCompetitor).toEqual([]);
  });
});

describe("getCompetitorMovements — worsened rank with a competitor improving above us", () => {
  it("includes the keyword with the correct takenByDomain", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: "Rival" }];
    mockState.snapshots = [
      // We worsened 3 → 9; competitor improved 7 → 2 and is now above us
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 3),
      snap(DATE_FROM, KW1.id, COMP, 7),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 9),
      snap(DATE_TO, KW1.id, COMP, 2),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(1);
    const m = result!.movements[0];
    expect(m.keyword).toBe(KW1.keyword);
    expect(m.ourPreviousPosition).toBe(3);
    expect(m.ourCurrentPosition).toBe(9);
    expect(m.delta).toBe(6); // positive = worsened
    expect(m.takenByDomain).toBe(COMP);
    expect(m.takenByLabel).toBe("Rival");
    expect(m.takenByPreviousPosition).toBe(7);
    expect(m.takenByCurrentPosition).toBe(2);
  });

  it("picks the best-ranked improving competitor when multiple qualify", async () => {
    const COMP2 = "second-rival.com";
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [
      { domain: COMP, label: "Rival A" },
      { domain: COMP2, label: "Rival B" },
    ];
    mockState.snapshots = [
      // We worsened 5 → 12; COMP improved 8 → 2, COMP2 improved 9 → 4
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 5),
      snap(DATE_FROM, KW1.id, COMP, 8),
      snap(DATE_FROM, KW1.id, COMP2, 9),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 12),
      snap(DATE_TO, KW1.id, COMP, 2),
      snap(DATE_TO, KW1.id, COMP2, 4),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(1);
    expect(result!.movements[0].takenByDomain).toBe(COMP); // curr 2 < 4
  });

  it("attributes a keyword we dropped out of the rankings for (position null) to the improving competitor", async () => {
    mockState.keywords = [{ ...KW1 }];
    mockState.competitors = [{ domain: COMP, label: null }];
    mockState.snapshots = [
      // We fell out entirely (5 → null); competitor improved 9 → 3
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 5),
      snap(DATE_FROM, KW1.id, COMP, 9),
      snap(DATE_TO, KW1.id, WEBSITE.domain, null),
      snap(DATE_TO, KW1.id, COMP, 3),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(1);
    const m = result!.movements[0];
    expect(m.ourCurrentPosition).toBeNull();
    expect(m.takenByDomain).toBe(COMP);
  });
});

describe("getCompetitorMovements — byCompetitor aggregation", () => {
  it("counts in byCompetitor match the movements list per domain", async () => {
    const COMP2 = "second-rival.com";
    const KW3 = { id: 12, keyword: "green widgets" } as const;
    mockState.keywords = [{ ...KW1 }, { ...KW2 }, { ...KW3 }];
    mockState.competitors = [
      { domain: COMP, label: "Rival A" },
      { domain: COMP2, label: "Rival B" },
    ];
    mockState.snapshots = [
      // KW1: lost to COMP (we 3→9; COMP 7→2)
      snap(DATE_FROM, KW1.id, WEBSITE.domain, 3),
      snap(DATE_FROM, KW1.id, COMP, 7),
      snap(DATE_TO, KW1.id, WEBSITE.domain, 9),
      snap(DATE_TO, KW1.id, COMP, 2),
      // KW2: lost to COMP (we 4→10; COMP 6→1)
      snap(DATE_FROM, KW2.id, WEBSITE.domain, 4),
      snap(DATE_FROM, KW2.id, COMP, 6),
      snap(DATE_TO, KW2.id, WEBSITE.domain, 10),
      snap(DATE_TO, KW2.id, COMP, 1),
      // KW3: lost to COMP2 (we 2→8; COMP2 5→1)
      snap(DATE_FROM, KW3.id, WEBSITE.domain, 2),
      snap(DATE_FROM, KW3.id, COMP2, 5),
      snap(DATE_TO, KW3.id, WEBSITE.domain, 8),
      snap(DATE_TO, KW3.id, COMP2, 1),
    ];

    const result = await getCompetitorMovements(1, "week");

    expect(result).not.toBeNull();
    expect(result!.keywordsLost).toBe(3);
    expect(result!.movements).toHaveLength(3);

    // Recompute counts from the movements list and compare
    const expected = new Map<string, number>();
    for (const m of result!.movements) {
      const domain = m.takenByDomain;
      if (domain == null) continue;
      expected.set(domain, (expected.get(domain) ?? 0) + 1);
    }
    expect(result!.byCompetitor).toHaveLength(expected.size);
    for (const row of result!.byCompetitor) {
      expect(row.keywordsTaken).toBe(expected.get(row.domain));
    }
    // Sorted descending by keywordsTaken: COMP (2) first, COMP2 (1) second
    expect(result!.byCompetitor[0]).toMatchObject({ domain: COMP, keywordsTaken: 2 });
    expect(result!.byCompetitor[1]).toMatchObject({ domain: COMP2, keywordsTaken: 1 });
  });
});
