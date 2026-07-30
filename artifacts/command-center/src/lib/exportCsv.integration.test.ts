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
