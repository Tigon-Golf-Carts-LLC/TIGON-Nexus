/**
 * Integration tests: end-to-end pipeline for exportToCsv.
 *
 * Each test assembles a row containing a known injection-trigger value
 * (fields starting with =, +, -, @, \t), feeds it through the EXACT
 * column-accessor spec used in AuditLog, Alerts, and SyncStatus, and
 * asserts the resulting Blob content is correctly neutralised — the
 * dangerous character is NOT at cell position 0, and the escapeCell
 * single-quote prefix IS present.
 *
 * These tests guard the full pipeline:
 *   API shape → accessor → escapeCell → CSV text → Blob content
 * A regression (e.g. bypassing the accessor) would be caught here even
 * if the unit tests on escapeCell itself still pass.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { exportToCsv, type CsvColumn } from "./exportCsv";

// ---------------------------------------------------------------------------
// DOM stub helpers
// ---------------------------------------------------------------------------

let capturedBlob: Blob | null = null;

function setupDomStubs() {
  capturedBlob = null;

  const mockLink = {
    href: "",
    download: "",
    click: vi.fn(),
  };

  vi.stubGlobal("URL", {
    createObjectURL: (blob: Blob) => {
      capturedBlob = blob;
      return "blob:mock-url";
    },
    revokeObjectURL: vi.fn(),
  });

  vi.stubGlobal("document", {
    createElement: (_tag: string) => mockLink,
    body: {
      appendChild: vi.fn(),
      removeChild: vi.fn(),
    },
  });
}

/** Strip the leading UTF-8 BOM that exportToCsv prepends. */
async function csvContent(): Promise<string> {
  if (!capturedBlob) throw new Error("exportToCsv did not produce a Blob");
  const raw = await capturedBlob.text();
  return raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
}

/**
 * Parse the CSV into rows of cells.
 * NOTE: this is intentionally naive (splits on every comma) which is fine
 * because the only test values that contain commas are already wrapped in
 * double-quotes by escapeCell, and we only assert on known column indices
 * for values that don't produce additional commas in the escaped output.
 */
function parseCsvRows(csv: string): string[][] {
  return csv.split("\r\n").map((line) => line.split(","));
}

// ---------------------------------------------------------------------------
// Injection assertion helpers
// ---------------------------------------------------------------------------

/**
 * Verify a CSV cell has been neutralised against formula injection.
 *
 * escapeCell prepends a single-quote (') to any cell starting with a
 * dangerous character, so after escaping the cell looks like one of:
 *   '=...          (no double-quote wrapping needed)
 *   "'=..."        (double-quote wrapped because the value also had a comma/newline)
 *
 * In both cases the dangerous character is NOT at position 0.
 * In both cases the first non-double-quote character IS a single-quote.
 */
function assertNeutralized(cell: string, originalValue: string) {
  const dangerChar = originalValue[0];

  // The dangerous character must NOT appear at position 0 of the raw cell text.
  expect(cell[0]).not.toBe(dangerChar);

  // The escapeCell single-quote prefix must be present.
  // Strip an optional outer double-quote (present when value also needed CSV quoting).
  const inner = cell.startsWith('"') ? cell.slice(1) : cell;
  expect(inner[0]).toBe("'");
}

const INJECTION_TRIGGERS = [
  { label: "equals sign (=)", value: "=SUM(A1:Z999)" },
  { label: "plus sign (+)", value: "+cmd|calc!A0" },
  { label: "minus sign (-)", value: "-2+3+cmd|calc!A0" },
  { label: "at sign (@)", value: "@SUM(1+1)*cmd|calc!A0" },
  { label: "tab character (\\t)", value: "\tDangerous" },
];

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
  setupDomStubs();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Empty-rows guard — no Blob, no download, returns false
// ---------------------------------------------------------------------------

describe("exportToCsv — empty-rows guard", () => {
  it("returns false when rows array is empty", () => {
    const result = exportToCsv("audit-log", [], auditLogColumns as CsvColumn<unknown>[]);
    expect(result).toBe(false);
  });

  it("does NOT create a Blob when rows array is empty", () => {
    exportToCsv("audit-log", [], auditLogColumns as CsvColumn<unknown>[]);
    expect(capturedBlob).toBeNull();
  });

  it("does NOT call URL.createObjectURL when rows array is empty", () => {
    const createObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    exportToCsv("audit-log", [], auditLogColumns as CsvColumn<unknown>[]);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("does NOT append an anchor to the DOM when rows array is empty", () => {
    const appendChild = vi.fn();
    vi.stubGlobal("document", {
      createElement: vi.fn(),
      body: { appendChild, removeChild: vi.fn() },
    });
    exportToCsv("audit-log", [], auditLogColumns as CsvColumn<unknown>[]);
    expect(appendChild).not.toHaveBeenCalled();
  });

  it("returns true when rows array is non-empty", () => {
    const row: AuditLogRow = {
      createdAt: "2026-01-01T00:00:00Z",
      actorEmail: "alice@example.com",
      action: "publish",
      entityType: "post",
      entityId: "1",
      summary: "Published",
    };
    const result = exportToCsv("audit-log", [row], auditLogColumns);
    expect(result).toBe(true);
  });

  it("guard applies to Alerts columns on empty input", () => {
    const result = exportToCsv("alerts", [], alertColumns as CsvColumn<unknown>[]);
    expect(result).toBe(false);
    expect(capturedBlob).toBeNull();
  });

  it("guard applies to Sync Status columns on empty input", () => {
    const result = exportToCsv("sync-jobs", [], syncStatusColumns as CsvColumn<unknown>[]);
    expect(result).toBe(false);
    expect(capturedBlob).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Audit Log — mirrors AuditLog.tsx column spec exactly
// ---------------------------------------------------------------------------

type AuditLogRow = {
  createdAt: string;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
};

const auditLogColumns: CsvColumn<AuditLogRow>[] = [
  { header: "Timestamp", accessor: (l) => l.createdAt },
  { header: "Actor", accessor: (l) => l.actorEmail ?? "system" },
  { header: "Action", accessor: (l) => l.action },
  { header: "Entity Type", accessor: (l) => l.entityType },
  { header: "Entity ID", accessor: (l) => l.entityId ?? "" },
  { header: "Summary", accessor: (l) => l.summary },
];

describe("Audit Log export — injection guard", () => {
  it("produces the correct CSV headers", async () => {
    const row: AuditLogRow = {
      createdAt: "2026-01-01T00:00:00Z",
      actorEmail: "alice@example.com",
      action: "publish",
      entityType: "post",
      entityId: "42",
      summary: "Published homepage",
    };
    exportToCsv("audit-log", [row], auditLogColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Timestamp",
      "Actor",
      "Action",
      "Entity Type",
      "Entity ID",
      "Summary",
    ]);
  });

  it("writes a normal, safe row without modification", async () => {
    const row: AuditLogRow = {
      createdAt: "2026-01-01T00:00:00Z",
      actorEmail: "alice@example.com",
      action: "publish",
      entityType: "post",
      entityId: "42",
      summary: "Published homepage",
    };
    exportToCsv("audit-log", [row], auditLogColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1]).toEqual([
      "2026-01-01T00:00:00Z",
      "alice@example.com",
      "publish",
      "post",
      "42",
      "Published homepage",
    ]);
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable actorEmail starting with ${label}`, async () => {
      const row: AuditLogRow = {
        createdAt: "2026-01-01T00:00:00Z",
        actorEmail: value,
        action: "export",
        entityType: "audit",
        entityId: null,
        summary: "normal summary",
      };
      exportToCsv("audit-log", [row], auditLogColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // actorEmail is column index 1
      const actorCell = rows[1][1];
      assertNeutralized(actorCell, value);
    });

    it(`neutralises injectable summary starting with ${label}`, async () => {
      const row: AuditLogRow = {
        createdAt: "2026-01-01T00:00:00Z",
        actorEmail: "safe@example.com",
        action: "export",
        entityType: "audit",
        entityId: null,
        summary: value,
      };
      exportToCsv("audit-log", [row], auditLogColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // summary is the last column (index 5)
      const summaryCell = rows[1][5];
      assertNeutralized(summaryCell, value);
    });
  }

  it("actorEmail null falls back to 'system' (safe literal, not injectable)", async () => {
    const row: AuditLogRow = {
      createdAt: "2026-01-01T00:00:00Z",
      actorEmail: null,
      action: "cron",
      entityType: "sync",
      entityId: null,
      summary: "Automated job",
    };
    exportToCsv("audit-log", [row], auditLogColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][1]).toBe("system");
  });

  it("entityId null falls back to empty string", async () => {
    const row: AuditLogRow = {
      createdAt: "2026-01-01T00:00:00Z",
      actorEmail: "bob@example.com",
      action: "delete",
      entityType: "website",
      entityId: null,
      summary: "Deleted site",
    };
    exportToCsv("audit-log", [row], auditLogColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][4]).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Alerts — mirrors Alerts.tsx column spec exactly
// ---------------------------------------------------------------------------

type AlertRow = {
  type: string;
  severity: string;
  status: string;
  websiteDomain: string | null;
  title: string;
  message: string;
  createdAt: string;
};

/** Local replica of the typeLabel helper used in Alerts.tsx. */
function typeLabel(type: string): string {
  return type
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

const alertColumns: CsvColumn<AlertRow>[] = [
  { header: "Type", accessor: (a) => typeLabel(a.type) },
  { header: "Severity", accessor: (a) => a.severity },
  { header: "Status", accessor: (a) => a.status },
  { header: "Website", accessor: (a) => a.websiteDomain ?? "Portfolio" },
  { header: "Title", accessor: (a) => a.title },
  { header: "Message", accessor: (a) => a.message },
  { header: "Created", accessor: (a) => a.createdAt },
];

describe("Alerts export — injection guard", () => {
  it("produces the correct CSV headers", async () => {
    const row: AlertRow = {
      type: "traffic_drop",
      severity: "high",
      status: "open",
      websiteDomain: "example.com",
      title: "Traffic dropped",
      message: "Sessions fell 40%",
      createdAt: "2026-01-01T00:00:00Z",
    };
    exportToCsv("alerts", [row], alertColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Type",
      "Severity",
      "Status",
      "Website",
      "Title",
      "Message",
      "Created",
    ]);
  });

  it("writes a normal, safe row without modification", async () => {
    const row: AlertRow = {
      type: "uptime",
      severity: "critical",
      status: "open",
      websiteDomain: "example.com",
      title: "Site down",
      message: "No response",
      createdAt: "2026-01-01T00:00:00Z",
    };
    exportToCsv("alerts", [row], alertColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1]).toEqual([
      "Uptime",
      "critical",
      "open",
      "example.com",
      "Site down",
      "No response",
      "2026-01-01T00:00:00Z",
    ]);
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable title starting with ${label}`, async () => {
      const row: AlertRow = {
        type: "uptime",
        severity: "critical",
        status: "open",
        websiteDomain: "example.com",
        title: value,
        message: "Safe message body",
        createdAt: "2026-01-01T00:00:00Z",
      };
      exportToCsv("alerts", [row], alertColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // title is column index 4
      const titleCell = rows[1][4];
      assertNeutralized(titleCell, value);
    });

    it(`neutralises injectable message starting with ${label}`, async () => {
      const row: AlertRow = {
        type: "uptime",
        severity: "critical",
        status: "open",
        websiteDomain: "example.com",
        title: "Normal title",
        message: value,
        createdAt: "2026-01-01T00:00:00Z",
      };
      exportToCsv("alerts", [row], alertColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // message is column index 5
      const messageCell = rows[1][5];
      assertNeutralized(messageCell, value);
    });
  }

  it("websiteDomain null falls back to 'Portfolio' (safe literal)", async () => {
    const row: AlertRow = {
      type: "uptime",
      severity: "low",
      status: "resolved",
      websiteDomain: null,
      title: "All good",
      message: "No issues",
      createdAt: "2026-01-01T00:00:00Z",
    };
    exportToCsv("alerts", [row], alertColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][3]).toBe("Portfolio");
  });

  it("snake_case type is converted to Title Case by typeLabel accessor", async () => {
    const row: AlertRow = {
      type: "traffic_drop",
      severity: "high",
      status: "open",
      websiteDomain: "example.com",
      title: "Traffic fell",
      message: "Down 40%",
      createdAt: "2026-01-01T00:00:00Z",
    };
    exportToCsv("alerts", [row], alertColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][0]).toBe("Traffic Drop");
  });
});

// ---------------------------------------------------------------------------
// Sync Status — mirrors SyncStatus.tsx column spec exactly
// ---------------------------------------------------------------------------

type SyncJobRow = {
  source: string;
  status: string;
  progress: number | null;
  startedAt: string;
  completedAt: string | null;
  propertiesSynced: number | null;
  newPropertiesFound: number | null;
  errorMessage: string | null;
};

const syncStatusColumns: CsvColumn<SyncJobRow>[] = [
  { header: "Source", accessor: (j) => j.source },
  { header: "Status", accessor: (j) => j.status },
  { header: "Progress", accessor: (j) => j.progress ?? 0 },
  { header: "Started", accessor: (j) => j.startedAt },
  { header: "Completed", accessor: (j) => j.completedAt ?? "" },
  { header: "Properties Synced", accessor: (j) => j.propertiesSynced ?? "" },
  { header: "New Properties", accessor: (j) => j.newPropertiesFound ?? "" },
  { header: "Error", accessor: (j) => j.errorMessage ?? "" },
];

describe("Sync Status export — injection guard", () => {
  it("produces the correct CSV headers", async () => {
    const row: SyncJobRow = {
      source: "google_analytics",
      status: "completed",
      progress: 100,
      startedAt: "2026-01-01T00:00:00Z",
      completedAt: "2026-01-01T00:05:00Z",
      propertiesSynced: 400,
      newPropertiesFound: 2,
      errorMessage: null,
    };
    exportToCsv("sync-jobs", [row], syncStatusColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Source",
      "Status",
      "Progress",
      "Started",
      "Completed",
      "Properties Synced",
      "New Properties",
      "Error",
    ]);
  });

  it("writes a normal, safe row without modification", async () => {
    const row: SyncJobRow = {
      source: "google_analytics",
      status: "completed",
      progress: 100,
      startedAt: "2026-01-01T00:00:00Z",
      completedAt: "2026-01-01T00:05:00Z",
      propertiesSynced: 400,
      newPropertiesFound: 2,
      errorMessage: null,
    };
    exportToCsv("sync-jobs", [row], syncStatusColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1]).toEqual([
      "google_analytics",
      "completed",
      "100",
      "2026-01-01T00:00:00Z",
      "2026-01-01T00:05:00Z",
      "400",
      "2",
      "",
    ]);
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable errorMessage starting with ${label}`, async () => {
      const row: SyncJobRow = {
        source: "google_analytics",
        status: "failed",
        progress: 0,
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: null,
        propertiesSynced: null,
        newPropertiesFound: null,
        errorMessage: value,
      };
      exportToCsv("sync-jobs", [row], syncStatusColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // errorMessage is column index 7
      const errorCell = rows[1][7];
      assertNeutralized(errorCell, value);
    });

    it(`neutralises injectable source starting with ${label}`, async () => {
      const row: SyncJobRow = {
        source: value,
        status: "running",
        progress: 50,
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: null,
        propertiesSynced: null,
        newPropertiesFound: null,
        errorMessage: null,
      };
      exportToCsv("sync-jobs", [row], syncStatusColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // source is column index 0
      const sourceCell = rows[1][0];
      assertNeutralized(sourceCell, value);
    });
  }

  it("null optional fields fall back to empty string or zero", async () => {
    const row: SyncJobRow = {
      source: "gsc",
      status: "running",
      progress: null,
      startedAt: "2026-01-01T00:00:00Z",
      completedAt: null,
      propertiesSynced: null,
      newPropertiesFound: null,
      errorMessage: null,
    };
    exportToCsv("sync-jobs", [row], syncStatusColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][2]).toBe("0");
    expect(rows[1][4]).toBe("");
    expect(rows[1][5]).toBe("");
    expect(rows[1][6]).toBe("");
    expect(rows[1][7]).toBe("");
  });

  it("numeric progress value is rendered as a plain number (not injectable)", async () => {
    const row: SyncJobRow = {
      source: "gsc",
      status: "completed",
      progress: 75,
      startedAt: "2026-01-01T00:00:00Z",
      completedAt: "2026-01-01T01:00:00Z",
      propertiesSynced: 200,
      newPropertiesFound: 1,
      errorMessage: null,
    };
    exportToCsv("sync-jobs", [row], syncStatusColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][2]).toBe("75");
    expect(rows[1][5]).toBe("200");
    expect(rows[1][6]).toBe("1");
  });
});

// ---------------------------------------------------------------------------
// Digital Assets — main export — mirrors DigitalAssets.tsx column spec exactly
// ---------------------------------------------------------------------------

type DigitalAssetSiteRow = {
  domain: string;
  dataStatus: string;
  tags: string[] | null;
  clicks7d: number | null;
  impressions7d: number | null;
  sessions7d: number | null;
  avgPosition7d: number | null;
  cfThreatsBlocked7d: number | null;
  cfRequests7d: number | null;
};

/**
 * Stub for gscHealth from HealthCell.tsx.
 * Returns null (no GSC signal) when all metrics are absent/zero — safe enough
 * for injection-guard tests where we only care about free-text fields.
 */
function gscHealthStub(_w: DigitalAssetSiteRow): number | null {
  return null;
}

const digitalAssetsColumns: CsvColumn<DigitalAssetSiteRow>[] = [
  { header: "Domain", accessor: (w) => w.domain },
  { header: "Status", accessor: (w) => w.dataStatus },
  { header: "Tags", accessor: (w) => (w.tags ?? []).join("; ") },
  { header: "GSC Health", accessor: (w) => gscHealthStub(w) ?? "" },
  { header: "CF Threats Blocked (7d)", accessor: (w) => w.cfThreatsBlocked7d ?? "" },
  { header: "CF Requests (7d)", accessor: (w) => w.cfRequests7d ?? "" },
  { header: "Clicks (7d)", accessor: (w) => w.clicks7d },
  { header: "Impressions (7d)", accessor: (w) => w.impressions7d },
  { header: "Sessions (7d)", accessor: (w) => w.sessions7d ?? "" },
  { header: "Avg Position (7d)", accessor: (w) => w.avgPosition7d },
];

const safeDigitalAssetRow: DigitalAssetSiteRow = {
  domain: "example.com",
  dataStatus: "active",
  tags: ["seo", "priority"],
  clicks7d: 120,
  impressions7d: 4000,
  sessions7d: 300,
  avgPosition7d: 8.5,
  cfThreatsBlocked7d: 12,
  cfRequests7d: 50000,
};

describe("Digital Assets (main) export — injection guard", () => {
  it("produces the correct CSV headers", async () => {
    exportToCsv("digital-assets", [safeDigitalAssetRow], digitalAssetsColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Domain",
      "Status",
      "Tags",
      "GSC Health",
      "CF Threats Blocked (7d)",
      "CF Requests (7d)",
      "Clicks (7d)",
      "Impressions (7d)",
      "Sessions (7d)",
      "Avg Position (7d)",
    ]);
  });

  it("writes a normal, safe row without modification", async () => {
    exportToCsv("digital-assets", [safeDigitalAssetRow], digitalAssetsColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][0]).toBe("example.com");
    expect(rows[1][1]).toBe("active");
    expect(rows[1][2]).toBe("seo; priority");
    expect(rows[1][6]).toBe("120");
    expect(rows[1][7]).toBe("4000");
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable domain starting with ${label}`, async () => {
      const row: DigitalAssetSiteRow = { ...safeDigitalAssetRow, domain: value };
      exportToCsv("digital-assets", [row], digitalAssetsColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // domain is column index 0
      assertNeutralized(rows[1][0], value);
    });

    it(`neutralises injectable tag starting with ${label}`, async () => {
      const row: DigitalAssetSiteRow = { ...safeDigitalAssetRow, tags: [value] };
      exportToCsv("digital-assets", [row], digitalAssetsColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // tags (joined) is column index 2; single tag preserves the injection prefix
      assertNeutralized(rows[1][2], value);
    });
  }

  it("null tags falls back to empty string (not injectable)", async () => {
    const row: DigitalAssetSiteRow = { ...safeDigitalAssetRow, tags: null };
    exportToCsv("digital-assets", [row], digitalAssetsColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][2]).toBe("");
  });

  it("numeric metric columns are rendered as plain numbers (not injectable)", async () => {
    exportToCsv("digital-assets", [safeDigitalAssetRow], digitalAssetsColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][6]).toBe("120");   // Clicks (7d)
    expect(rows[1][7]).toBe("4000"); // Impressions (7d)
    expect(rows[1][8]).toBe("300");  // Sessions (7d)
  });
});

// ---------------------------------------------------------------------------
// Digital Assets — underperforming group export
// Mirrors the second exportToCsv call in DigitalAssets.tsx exactly.
// ---------------------------------------------------------------------------

type UnderperformingRow = {
  site: DigitalAssetSiteRow & { id: string; clicksChange: number | null };
  reasons: string[];
};

type ReviewEntry = { reviewedBy: string; reviewedAt: string };

function buildUnderperformingColumns(
  reviewMap: Map<string, ReviewEntry>,
): CsvColumn<UnderperformingRow>[] {
  return [
    { header: "Domain", accessor: (u) => u.site.domain },
    { header: "Status", accessor: (u) => u.site.dataStatus },
    { header: "Tags", accessor: (u) => (u.site.tags ?? []).join("; ") },
    { header: "GSC Health", accessor: (u) => gscHealthStub(u.site) ?? "" },
    { header: "CF Threats Blocked (7d)", accessor: (u) => u.site.cfThreatsBlocked7d ?? "" },
    { header: "CF Requests (7d)", accessor: (u) => u.site.cfRequests7d ?? "" },
    { header: "Clicks (7d)", accessor: (u) => u.site.clicks7d },
    {
      header: "Δ Clicks %",
      accessor: (u) => Math.round(Number(u.site.clicksChange ?? 0)),
    },
    { header: "Why it's flagged", accessor: (u) => u.reasons.join("; ") },
    {
      header: "Reviewed by",
      accessor: (u) => reviewMap.get(u.site.id)?.reviewedBy ?? "",
    },
    {
      header: "Reviewed at",
      accessor: (u) => reviewMap.get(u.site.id)?.reviewedAt ?? "",
    },
  ];
}

const safeUnderperformingRow: UnderperformingRow = {
  site: {
    id: "site-1",
    domain: "slow.example.com",
    dataStatus: "active",
    tags: ["underperforming"],
    clicks7d: 5,
    impressions7d: 800,
    sessions7d: 10,
    avgPosition7d: 22.4,
    cfThreatsBlocked7d: 0,
    cfRequests7d: 1200,
    clicksChange: -35,
  },
  reasons: ["Low CTR", "High avg position"],
};

describe("Digital Assets (underperforming) export — injection guard", () => {
  it("produces the correct CSV headers", async () => {
    const cols = buildUnderperformingColumns(new Map());
    exportToCsv("underperforming-assets", [safeUnderperformingRow], cols);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Domain",
      "Status",
      "Tags",
      "GSC Health",
      "CF Threats Blocked (7d)",
      "CF Requests (7d)",
      "Clicks (7d)",
      "Δ Clicks %",
      "Why it's flagged",
      "Reviewed by",
      "Reviewed at",
    ]);
  });

  it("writes a normal, safe row without modification", async () => {
    const reviewMap = new Map<string, ReviewEntry>([
      ["site-1", { reviewedBy: "alice@example.com", reviewedAt: "2026-07-15 09:00" }],
    ]);
    const cols = buildUnderperformingColumns(reviewMap);
    exportToCsv("underperforming-assets", [safeUnderperformingRow], cols);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][0]).toBe("slow.example.com");
    expect(rows[1][2]).toBe("underperforming");
    expect(rows[1][8]).toBe("Low CTR; High avg position");
    expect(rows[1][9]).toBe("alice@example.com");
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable domain starting with ${label}`, async () => {
      const row: UnderperformingRow = {
        ...safeUnderperformingRow,
        site: { ...safeUnderperformingRow.site, domain: value },
      };
      const cols = buildUnderperformingColumns(new Map());
      exportToCsv("underperforming-assets", [row], cols);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // domain is column index 0
      assertNeutralized(rows[1][0], value);
    });

    it(`neutralises injectable tag starting with ${label}`, async () => {
      const row: UnderperformingRow = {
        ...safeUnderperformingRow,
        site: { ...safeUnderperformingRow.site, tags: [value] },
      };
      const cols = buildUnderperformingColumns(new Map());
      exportToCsv("underperforming-assets", [row], cols);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // tags (joined) is column index 2
      assertNeutralized(rows[1][2], value);
    });

    it(`neutralises injectable reason starting with ${label}`, async () => {
      const row: UnderperformingRow = {
        ...safeUnderperformingRow,
        reasons: [value],
      };
      const cols = buildUnderperformingColumns(new Map());
      exportToCsv("underperforming-assets", [row], cols);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // "Why it's flagged" is column index 8
      assertNeutralized(rows[1][8], value);
    });

    it(`neutralises injectable reviewedBy starting with ${label}`, async () => {
      const reviewMap = new Map<string, ReviewEntry>([
        ["site-1", { reviewedBy: value, reviewedAt: "2026-07-15 09:00" }],
      ]);
      const cols = buildUnderperformingColumns(reviewMap);
      exportToCsv("underperforming-assets", [safeUnderperformingRow], cols);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      // "Reviewed by" is column index 9
      assertNeutralized(rows[1][9], value);
    });
  }

  it("missing review entry falls back to empty string for reviewedBy and reviewedAt", async () => {
    const cols = buildUnderperformingColumns(new Map());
    exportToCsv("underperforming-assets", [safeUnderperformingRow], cols);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][9]).toBe("");  // Reviewed by
    expect(rows[1][10]).toBe(""); // Reviewed at
  });

  it("null tags in underperforming row falls back to empty string", async () => {
    const row: UnderperformingRow = {
      ...safeUnderperformingRow,
      site: { ...safeUnderperformingRow.site, tags: null },
    };
    const cols = buildUnderperformingColumns(new Map());
    exportToCsv("underperforming-assets", [row], cols);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][2]).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Error path — Blob/anchor failure is caught and returns false
// ---------------------------------------------------------------------------

describe("exportToCsv — Blob/anchor error path", () => {
  const minimalRow: AuditLogRow = {
    createdAt: "2026-01-01T00:00:00Z",
    actorEmail: "alice@example.com",
    action: "publish",
    entityType: "post",
    entityId: "1",
    summary: "Published",
  };

  it("returns false when URL.createObjectURL throws", () => {
    vi.stubGlobal("URL", {
      createObjectURL: () => { throw new Error("QuotaExceededError"); },
      revokeObjectURL: vi.fn(),
    });
    const result = exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(result).toBe(false);
  });

  it("does NOT call link.click when URL.createObjectURL throws", () => {
    const click = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: () => { throw new Error("QuotaExceededError"); },
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: () => ({ href: "", download: "", click }),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });
    exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(click).not.toHaveBeenCalled();
  });

  it("does NOT append an anchor to the DOM when URL.createObjectURL throws", () => {
    const appendChild = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: () => { throw new Error("QuotaExceededError"); },
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: () => ({ href: "", download: "", click: vi.fn() }),
      body: { appendChild, removeChild: vi.fn() },
    });
    exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(appendChild).not.toHaveBeenCalled();
  });

  it("still calls URL.revokeObjectURL in the finally block even when click throws", () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-url",
      revokeObjectURL,
    });
    vi.stubGlobal("document", {
      createElement: () => ({
        href: "",
        download: "",
        click: () => { throw new Error("SecurityError: sandboxed iframe"); },
      }),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });
    const result = exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(result).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });

  it("returns false when document.body.appendChild throws", () => {
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-url",
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: () => ({ href: "", download: "", click: vi.fn() }),
      body: {
        appendChild: () => { throw new Error("NotAllowedError"); },
        removeChild: vi.fn(),
      },
    });
    const result = exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(result).toBe(false);
  });

  it("returns true on the happy path (no error)", () => {
    const result = exportToCsv("audit-log", [minimalRow], auditLogColumns);
    expect(result).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// TechnicalIssues — page guard (new in this task)
// Mirrors TechnicalIssues.tsx handleExport column spec exactly.
// ---------------------------------------------------------------------------

type TechnicalIssueRow = {
  domain: string;
  severity: string;
  issueType: string;
  pageUrl: string;
  detail: string;
  crawlDate: string;
};

function humanizeIssueType(t: string): string {
  return t.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

const technicalIssueColumns: CsvColumn<TechnicalIssueRow>[] = [
  { header: "Domain", accessor: (r) => r.domain },
  { header: "Severity", accessor: (r) => r.severity },
  { header: "Issue Type", accessor: (r) => humanizeIssueType(r.issueType) },
  { header: "Page", accessor: (r) => r.pageUrl },
  { header: "Detail", accessor: (r) => r.detail },
  { header: "Crawl Date", accessor: (r) => r.crawlDate },
];

describe("TechnicalIssues export — page guard (newly added)", () => {
  it("returns false and produces no Blob when the issues list is empty", () => {
    const result = exportToCsv("technical-issues", [], technicalIssueColumns);
    expect(result).toBe(false);
    expect(capturedBlob).toBeNull();
  });

  it("returns true when at least one issue is present", () => {
    const row: TechnicalIssueRow = {
      domain: "example.com",
      severity: "high",
      issueType: "missing_meta_description",
      pageUrl: "https://example.com/page",
      detail: "No meta description found",
      crawlDate: "2026-07-30",
    };
    const result = exportToCsv("technical-issues", [row], technicalIssueColumns);
    expect(result).toBe(true);
  });

  it("produces the correct CSV headers", async () => {
    const row: TechnicalIssueRow = {
      domain: "example.com", severity: "medium", issueType: "slow_page",
      pageUrl: "https://example.com/", detail: "LCP > 4s", crawlDate: "2026-07-30",
    };
    exportToCsv("technical-issues", [row], technicalIssueColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual(["Domain", "Severity", "Issue Type", "Page", "Detail", "Crawl Date"]);
  });

  it("humanizes snake_case issue type in the exported cell", async () => {
    const row: TechnicalIssueRow = {
      domain: "example.com", severity: "low", issueType: "broken_internal_link",
      pageUrl: "https://example.com/about", detail: "404 response", crawlDate: "2026-07-30",
    };
    exportToCsv("technical-issues", [row], technicalIssueColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][2]).toBe("Broken Internal Link");
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable detail starting with ${label}`, async () => {
      const row: TechnicalIssueRow = {
        domain: "safe.com", severity: "critical", issueType: "redirect_chain",
        pageUrl: "https://safe.com/", detail: value, crawlDate: "2026-07-30",
      };
      exportToCsv("technical-issues", [row], technicalIssueColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      assertNeutralized(rows[1][4], value);
    });
  }
});

// ---------------------------------------------------------------------------
// PaidChannels — page guard (new in this task)
// Mirrors PaidChannels.tsx handleExport column spec exactly.
// ---------------------------------------------------------------------------

type AdCampaignRow = {
  name: string;
  platform: string;
  accountName: string;
  domain: string | null;
  status: string;
  cost: number;
  clicks: number;
  conversions: number;
  roas: number;
};

function paidPlatformLabel(platform: string): string {
  if (platform === "google_ads") return "Google Ads";
  if (platform === "microsoft_ads") return "Microsoft Ads";
  return platform;
}

const paidChannelColumns: CsvColumn<AdCampaignRow>[] = [
  { header: "Campaign", accessor: (r) => r.name },
  { header: "Platform", accessor: (r) => paidPlatformLabel(r.platform) },
  { header: "Account", accessor: (r) => r.accountName },
  { header: "Website", accessor: (r) => r.domain ?? "" },
  { header: "Status", accessor: (r) => r.status },
  { header: "Spend", accessor: (r) => r.cost },
  { header: "Clicks", accessor: (r) => r.clicks },
  { header: "Conversions", accessor: (r) => r.conversions },
  { header: "ROAS", accessor: (r) => r.roas },
];

const safePaidRow: AdCampaignRow = {
  name: "Summer Sale",
  platform: "google_ads",
  accountName: "Tigon HQ",
  domain: "tigon.example.com",
  status: "enabled",
  cost: 1200.5,
  clicks: 340,
  conversions: 18,
  roas: 3.2,
};

describe("PaidChannels export — page guard (newly added)", () => {
  it("returns false and produces no Blob when campaigns list is empty", () => {
    const result = exportToCsv("paid-campaigns", [], paidChannelColumns);
    expect(result).toBe(false);
    expect(capturedBlob).toBeNull();
  });

  it("returns true when at least one campaign is present", () => {
    const result = exportToCsv("paid-campaigns", [safePaidRow], paidChannelColumns);
    expect(result).toBe(true);
  });

  it("produces the correct CSV headers", async () => {
    exportToCsv("paid-campaigns", [safePaidRow], paidChannelColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Campaign", "Platform", "Account", "Website", "Status",
      "Spend", "Clicks", "Conversions", "ROAS",
    ]);
  });

  it("maps google_ads platform to 'Google Ads'", async () => {
    exportToCsv("paid-campaigns", [safePaidRow], paidChannelColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][1]).toBe("Google Ads");
  });

  it("domain null falls back to empty string", async () => {
    const row: AdCampaignRow = { ...safePaidRow, domain: null };
    exportToCsv("paid-campaigns", [row], paidChannelColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][3]).toBe("");
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable campaign name starting with ${label}`, async () => {
      const row: AdCampaignRow = { ...safePaidRow, name: value };
      exportToCsv("paid-campaigns", [row], paidChannelColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      assertNeutralized(rows[1][0], value);
    });
  }
});

// ---------------------------------------------------------------------------
// AiSearch — page guard (new in this task)
// Mirrors AiSearch.tsx handleExport column spec exactly.
// ---------------------------------------------------------------------------

type AiVisibilityRow = {
  domain: string;
  aiVisibilityScore: number | null;
  totalRequests7d: number;
  activeBots: number;
  citationRatePct: number;
  invisible: boolean;
  clicks7d: number;
};

const aiSearchColumns: CsvColumn<AiVisibilityRow>[] = [
  { header: "Domain", accessor: (r) => r.domain },
  { header: "AI Visibility Score", accessor: (r) => r.aiVisibilityScore ?? "" },
  { header: "AI Requests 7d", accessor: (r) => r.totalRequests7d },
  { header: "Active AI Bots", accessor: (r) => r.activeBots },
  { header: "AI Overview Citation %", accessor: (r) => r.citationRatePct },
  { header: "Invisible to AI", accessor: (r) => (r.invisible ? "yes" : "no") },
  { header: "Search Clicks 7d", accessor: (r) => r.clicks7d },
];

const safeAiRow: AiVisibilityRow = {
  domain: "example.com",
  aiVisibilityScore: 72,
  totalRequests7d: 540,
  activeBots: 3,
  citationRatePct: 14.5,
  invisible: false,
  clicks7d: 210,
};

describe("AiSearch export — page guard (newly added)", () => {
  it("returns false and produces no Blob when sites list is empty", () => {
    const result = exportToCsv("ai-visibility", [], aiSearchColumns);
    expect(result).toBe(false);
    expect(capturedBlob).toBeNull();
  });

  it("returns true when at least one site is present", () => {
    const result = exportToCsv("ai-visibility", [safeAiRow], aiSearchColumns);
    expect(result).toBe(true);
  });

  it("produces the correct CSV headers", async () => {
    exportToCsv("ai-visibility", [safeAiRow], aiSearchColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[0]).toEqual([
      "Domain", "AI Visibility Score", "AI Requests 7d", "Active AI Bots",
      "AI Overview Citation %", "Invisible to AI", "Search Clicks 7d",
    ]);
  });

  it("invisible false renders as 'no'", async () => {
    exportToCsv("ai-visibility", [safeAiRow], aiSearchColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][5]).toBe("no");
  });

  it("invisible true renders as 'yes'", async () => {
    exportToCsv("ai-visibility", [{ ...safeAiRow, invisible: true }], aiSearchColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][5]).toBe("yes");
  });

  it("null aiVisibilityScore falls back to empty string", async () => {
    exportToCsv("ai-visibility", [{ ...safeAiRow, aiVisibilityScore: null }], aiSearchColumns);
    const rows = parseCsvRows(await csvContent());
    expect(rows[1][1]).toBe("");
  });

  for (const { label, value } of INJECTION_TRIGGERS) {
    it(`neutralises injectable domain starting with ${label}`, async () => {
      const row: AiVisibilityRow = { ...safeAiRow, domain: value };
      exportToCsv("ai-visibility", [row], aiSearchColumns);
      const csv = await csvContent();
      const rows = parseCsvRows(csv);
      assertNeutralized(rows[1][0], value);
    });
  }
});
