/**
 * Export-guard tests for TechnicalIssues, PaidChannels, and AiSearch pages.
 *
 * Each page has an exportToCsv call site guarded by:
 *
 *   const downloaded = exportToCsv(...);
 *   if (!downloaded) {
 *     toast({ title: "Nothing to export", ... });
 *   }
 *
 * These tests:
 *   1. Use the exact column specs from each page.
 *   2. Confirm exportToCsv returns false and creates no Blob when rows is empty.
 *   3. Simulate the handleExport callback with a mock toast to confirm the
 *      "Nothing to export" toast fires (and does NOT fire when data is present).
 *
 * This guard is the only user-visible protection against silent CSV no-ops, so
 * a regression (accidental removal or bypass) must be caught here.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { exportToCsv, type CsvColumn } from "./exportCsv";

// ---------------------------------------------------------------------------
// DOM stub helpers (shared with exportCsv.integration.test.ts pattern)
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

beforeEach(() => {
  setupDomStubs();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// RFC 4180 CSV helpers (module-level — shared by all newline-injection tests)
// ---------------------------------------------------------------------------

// Split a CSV string into logical rows, respecting RFC 4180 quoted fields.
// A \r\n inside a quoted cell is part of the cell value, NOT a row boundary.
function splitLogicalRows(csv: string): string[] {
  const rows: string[] = [];
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      // Doubled quote inside a quoted field — skip the next char
      if (inQuote && csv[i + 1] === '"') {
        i++;
      } else {
        inQuote = !inQuote;
      }
    } else if (!inQuote && ch === '\r' && csv[i + 1] === '\n') {
      rows.push(csv.slice(start, i));
      i++; // skip the \n
      start = i + 1;
    }
  }
  // Push the last row (no trailing \r\n from exportToCsv)
  if (start < csv.length) {
    rows.push(csv.slice(start));
  }
  return rows.filter(Boolean);
}

// Minimal RFC 4180 row parser used for newline-injection tests. It handles
// quoted cells (including embedded doubled quotes and embedded newlines) and
// plain cells correctly.
function parseCsvRow(row: string): string[] {
  const cells: string[] = [];
  let i = 0;
  while (i <= row.length) {
    if (i === row.length) {
      // trailing empty field after a comma
      break;
    }
    if (row[i] === '"') {
      let cell = "";
      i++; // skip opening quote
      while (i < row.length) {
        if (row[i] === '"') {
          if (row[i + 1] === '"') {
            // escaped double-quote
            cell += '"';
            i += 2;
          } else {
            i++; // skip closing quote
            break;
          }
        } else {
          cell += row[i];
          i++;
        }
      }
      cells.push(cell);
      if (row[i] === ",") i++;
    } else {
      const end = row.indexOf(",", i);
      if (end === -1) {
        cells.push(row.slice(i));
        break;
      } else {
        cells.push(row.slice(i, end));
        i = end + 1;
      }
    }
  }
  return cells;
}

// ---------------------------------------------------------------------------
// Shared toast-mock factory
// Simulates the handleExport callback found in each page component:
//
//   const downloaded = exportToCsv(filename, rows, columns);
//   if (!downloaded) {
//     toast({ title: "Nothing to export", ... });
//   }
// ---------------------------------------------------------------------------

function makeHandleExport<T>(
  filename: string,
  getRows: () => T[],
  columns: CsvColumn<T>[],
  toast: (opts: { title: string }) => void,
) {
  return () => {
    const downloaded = exportToCsv(filename, getRows(), columns);
    if (!downloaded) {
      toast({ title: "Nothing to export" });
    }
  };
}

// ---------------------------------------------------------------------------
// TechnicalIssues — mirrors TechnicalIssues.tsx column spec exactly
// ---------------------------------------------------------------------------

function humanizeIssueType(issueType: string): string {
  return issueType
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

type TechnicalIssueRow = {
  domain: string;
  severity: string;
  issueType: string;
  pageUrl: string;
  detail: string;
  crawlDate: string;
};

const technicalIssuesColumns: CsvColumn<TechnicalIssueRow>[] = [
  { header: "Domain", accessor: (r) => r.domain },
  { header: "Severity", accessor: (r) => r.severity },
  { header: "Issue Type", accessor: (r) => humanizeIssueType(r.issueType) },
  { header: "Page", accessor: (r) => r.pageUrl },
  { header: "Detail", accessor: (r) => r.detail },
  { header: "Crawl Date", accessor: (r) => r.crawlDate },
];

const sampleTechnicalIssue: TechnicalIssueRow = {
  domain: "example.com",
  severity: "critical",
  issueType: "missing_title",
  pageUrl: "https://example.com/page",
  detail: "Title tag is absent",
  crawlDate: "2026-07-01T00:00:00Z",
};

describe("TechnicalIssues export guard", () => {
  describe("empty rows (no issues match filters)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("technical-issues", [], technicalIssuesColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("technical-issues", [], technicalIssuesColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("technical-issues", [], technicalIssuesColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: TechnicalIssueRow[] = [];
      const handleExport = makeHandleExport(
        "technical-issues",
        () => rows,
        technicalIssuesColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (issues present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(
        exportToCsv("technical-issues", [sampleTechnicalIssue], technicalIssuesColumns),
      ).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("technical-issues", [sampleTechnicalIssue], technicalIssuesColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleTechnicalIssue];
      const handleExport = makeHandleExport(
        "technical-issues",
        () => rows,
        technicalIssuesColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("technical-issues", [sampleTechnicalIssue], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Domain,Severity,Issue Type,Page,Detail,Crawl Date");
    });

    it("humanizeIssueType converts snake_case to Title Case for export", async () => {
      const row: TechnicalIssueRow = { ...sampleTechnicalIssue, issueType: "broken_link" };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain("Broken Link");
    });
  });

  describe("TechnicalIssues export guard — newline injection in Page URL and Detail", () => {
    it("a pageUrl with \\n is quoted and does NOT split into extra rows", async () => {
      const row: TechnicalIssueRow = {
        ...sampleTechnicalIssue,
        pageUrl: "https://example.com/page\ninjected",
      };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n");
      // header + exactly 1 data row
      expect(lines).toHaveLength(2);
    });

    it("a pageUrl with \\n is wrapped in double-quotes in the output", async () => {
      const row: TechnicalIssueRow = {
        ...sampleTechnicalIssue,
        pageUrl: "https://example.com/page\ninjected",
      };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain('"https://example.com/page\ninjected"');
    });

    it("a pageUrl with \\r\\n is wrapped in double-quotes, preventing formula/row injection", async () => {
      // RFC 4180: a quoted cell may contain CRLF; a real CSV parser won't split on it.
      // Naive split("\r\n") *would* break inside the quoted cell, so we verify quoting
      // rather than naively counting split lines — the quoting IS the guard.
      const row: TechnicalIssueRow = {
        ...sampleTechnicalIssue,
        pageUrl: "https://example.com/page\r\ninjected",
      };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // The quoted URL must appear somewhere in the full CSV text
      expect(csv).toContain('"https://example.com/page\r\ninjected"');
    });

    it("a pageUrl with \\r\\n is NOT emitted bare (unquoted) anywhere in the output", async () => {
      const row: TechnicalIssueRow = {
        ...sampleTechnicalIssue,
        pageUrl: "https://example.com/page\r\ninjected",
      };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // The bare (unquoted) URL must NOT appear — every occurrence must be inside quotes
      expect(csv).not.toContain(",https://example.com/page\r\ninjected,");
      expect(csv).not.toContain(",https://example.com/page\r\ninjected\r\n");
    });

    it("a detail string with \\n is quoted and does NOT split into extra rows", async () => {
      const row: TechnicalIssueRow = {
        ...sampleTechnicalIssue,
        detail: "Title tag is absent\ninjected second line",
      };
      exportToCsv("technical-issues", [row], technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n");
      expect(lines).toHaveLength(2);
    });

    it("total row count equals header + input rows when all URLs contain \\n", async () => {
      const rows: TechnicalIssueRow[] = [
        { ...sampleTechnicalIssue, pageUrl: "https://a.com/\nfoo" },
        { ...sampleTechnicalIssue, pageUrl: "https://b.com/\nbar" },
        { ...sampleTechnicalIssue, pageUrl: "https://c.com/\nbaz" },
      ];
      exportToCsv("technical-issues", rows, technicalIssuesColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n");
      // header + 3 data rows
      expect(lines).toHaveLength(1 + rows.length);
    });
  });
});

// ---------------------------------------------------------------------------
// PaidChannels — mirrors PaidChannels.tsx column spec exactly
// ---------------------------------------------------------------------------

function platformLabel(platform: string): string {
  if (platform === "google_ads") return "Google Ads";
  if (platform === "microsoft_ads") return "Microsoft Ads";
  return platform;
}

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

const paidChannelsColumns: CsvColumn<AdCampaignRow>[] = [
  { header: "Campaign", accessor: (r) => r.name },
  { header: "Platform", accessor: (r) => platformLabel(r.platform) },
  { header: "Account", accessor: (r) => r.accountName },
  { header: "Website", accessor: (r) => r.domain ?? "" },
  { header: "Status", accessor: (r) => r.status },
  { header: "Spend", accessor: (r) => r.cost },
  { header: "Clicks", accessor: (r) => r.clicks },
  { header: "Conversions", accessor: (r) => r.conversions },
  { header: "ROAS", accessor: (r) => r.roas },
];

const sampleCampaign: AdCampaignRow = {
  name: "Brand – Golf Carts",
  platform: "google_ads",
  accountName: "Tigon Golf Carts",
  domain: "tigongolfcarts.com",
  status: "enabled",
  cost: 1200.5,
  clicks: 340,
  conversions: 18,
  roas: 4.2,
};

describe("PaidChannels export guard", () => {
  describe("empty rows (no campaigns)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("paid-campaigns", [], paidChannelsColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("paid-campaigns", [], paidChannelsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("paid-campaigns", [], paidChannelsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: AdCampaignRow[] = [];
      const handleExport = makeHandleExport(
        "paid-campaigns",
        () => rows,
        paidChannelsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (campaigns present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(exportToCsv("paid-campaigns", [sampleCampaign], paidChannelsColumns)).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("paid-campaigns", [sampleCampaign], paidChannelsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleCampaign];
      const handleExport = makeHandleExport(
        "paid-campaigns",
        () => rows,
        paidChannelsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("paid-campaigns", [sampleCampaign], paidChannelsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe(
        "Campaign,Platform,Account,Website,Status,Spend,Clicks,Conversions,ROAS",
      );
    });

    it("platformLabel converts google_ads to 'Google Ads' for export", async () => {
      exportToCsv("paid-campaigns", [sampleCampaign], paidChannelsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain("Google Ads");
    });

    it("null domain falls back to empty string for unlinked campaigns", async () => {
      const row: AdCampaignRow = { ...sampleCampaign, domain: null };
      exportToCsv("paid-campaigns", [row], paidChannelsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[3]).toBe("");
    });
  });
});

// ---------------------------------------------------------------------------
// Alerts — mirrors Alerts.tsx column spec exactly
// ---------------------------------------------------------------------------

const TYPE_LABEL: Record<string, string> = {
  anomaly_clicks: "Clicks anomaly",
  anomaly_impressions: "Impressions anomaly",
  anomaly_sessions: "Sessions anomaly",
  traffic_drop: "Traffic drop",
  index_drop: "Index drop",
  manual_action: "Manual action",
  security_issue: "Security issue",
  merchant_disapproval: "Merchant disapproval",
  connection_broken: "Connection broken",
  post_failed: "Post failed",
  uptime_down: "Uptime down",
  ssl_expiring: "SSL expiring",
  test: "Test",
};

function alertTypeLabel(type: string): string {
  return TYPE_LABEL[type] ?? type.replace(/_/g, " ");
}

type AlertStatus = "open" | "acknowledged" | "resolved";
type AlertSeverity = "critical" | "high" | "medium" | "low" | "info";

type AlertRow = {
  id: string;
  type: string;
  severity: AlertSeverity;
  status: AlertStatus;
  websiteDomain: string | null;
  title: string;
  message: string;
  createdAt: string;
};

const alertsColumns: CsvColumn<AlertRow>[] = [
  { header: "Type", accessor: (a) => alertTypeLabel(a.type) },
  { header: "Severity", accessor: (a) => a.severity },
  { header: "Status", accessor: (a) => a.status },
  { header: "Website", accessor: (a) => a.websiteDomain ?? "Portfolio" },
  { header: "Title", accessor: (a) => a.title },
  { header: "Message", accessor: (a) => a.message },
  { header: "Created", accessor: (a) => a.createdAt },
];

const resolvedAlerts: AlertRow[] = [
  {
    id: "alert-1",
    type: "uptime_down",
    severity: "critical",
    status: "resolved",
    websiteDomain: "tigongolfcarts.com",
    title: "Site down",
    message: "tigongolfcarts.com returned HTTP 503",
    createdAt: "2026-07-28T08:00:00Z",
  },
  {
    id: "alert-2",
    type: "ssl_expiring",
    severity: "high",
    status: "resolved",
    websiteDomain: "golfsupport.com",
    title: "SSL certificate expiring",
    message: "Certificate expires in 7 days",
    createdAt: "2026-07-27T12:00:00Z",
  },
  {
    id: "alert-3",
    type: "traffic_drop",
    severity: "medium",
    status: "resolved",
    websiteDomain: null,
    title: "Portfolio traffic drop",
    message: "Overall sessions down 35% vs prior week",
    createdAt: "2026-07-26T09:30:00Z",
  },
];

const openAlert: AlertRow = {
  id: "alert-4",
  type: "anomaly_clicks",
  severity: "low",
  status: "open",
  websiteDomain: "deals.tigongolfcarts.com",
  title: "Click anomaly detected",
  message: "Clicks spiked 4× above baseline",
  createdAt: "2026-07-29T15:45:00Z",
};

describe("Alerts export guard", () => {
  describe("filtered-empty case (non-empty raw data, all rows filtered out)", () => {
    it("exportToCsv returns false when all alerts are resolved but filter is 'open'", () => {
      // Simulate what the component does: params include { status: "open" }, so the
      // API returns only open alerts. When all alerts are resolved, the API returns [].
      const statusFilter: AlertStatus = "open";
      const filteredRows = resolvedAlerts.filter((a) => a.status === statusFilter);
      expect(filteredRows).toHaveLength(0);
      expect(exportToCsv("alerts", filteredRows, alertsColumns)).toBe(false);
    });

    it("no Blob is created when all resolved alerts are filtered to 'open'", () => {
      const filteredRows = resolvedAlerts.filter((a) => a.status === "open");
      exportToCsv("alerts", filteredRows, alertsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("toast fires when all resolved alerts are filtered to 'open'", () => {
      const mockToast = vi.fn();
      const filteredRows = resolvedAlerts.filter((a) => a.status === "open");
      const handleExport = makeHandleExport("alerts", () => filteredRows, alertsColumns, mockToast);

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });

    it("toast fires when mixed alerts are all filtered out by severity", () => {
      const mockToast = vi.fn();
      const mixedAlerts = [...resolvedAlerts, openAlert];
      // Filter to 'info' severity — none of the sample rows have it
      const filteredRows = mixedAlerts.filter((a) => a.severity === "info");
      expect(filteredRows).toHaveLength(0);
      const handleExport = makeHandleExport("alerts", () => filteredRows, alertsColumns, mockToast);

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (alerts survive the filter)", () => {
    it("exportToCsv returns true when at least one alert matches the filter", () => {
      const mixedAlerts = [...resolvedAlerts, openAlert];
      const filteredRows = mixedAlerts.filter((a) => a.status === "open");
      expect(filteredRows).toHaveLength(1);
      expect(exportToCsv("alerts", filteredRows, alertsColumns)).toBe(true);
    });

    it("a Blob is created when filtered alerts are non-empty", () => {
      const filteredRows = resolvedAlerts.filter((a) => a.status === "resolved");
      expect(filteredRows.length).toBeGreaterThan(0);
      exportToCsv("alerts", filteredRows, alertsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast does NOT fire when filtered alerts are non-empty", () => {
      const mockToast = vi.fn();
      const filteredRows = resolvedAlerts.filter((a) => a.status === "resolved");
      const handleExport = makeHandleExport("alerts", () => filteredRows, alertsColumns, mockToast);

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("alerts", [openAlert], alertsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Type,Severity,Status,Website,Title,Message,Created");
    });

    it("alertTypeLabel converts type keys to human labels for export", async () => {
      exportToCsv("alerts", [openAlert], alertsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain("Clicks anomaly");
    });

    it("null websiteDomain falls back to 'Portfolio' for portfolio-level alerts", async () => {
      const portfolioAlert = resolvedAlerts.find((a) => a.websiteDomain === null)!;
      exportToCsv("alerts", [portfolioAlert], alertsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[3]).toBe("Portfolio");
    });
  });
});

// ---------------------------------------------------------------------------
// AiSearch — mirrors AiSearch.tsx column spec exactly
// ---------------------------------------------------------------------------

type AiVisibilitySiteRow = {
  domain: string;
  aiVisibilityScore: number | null;
  totalRequests7d: number;
  activeBots: number;
  citationRatePct: number;
  invisible: boolean;
  clicks7d: number;
};

const aiSearchColumns: CsvColumn<AiVisibilitySiteRow>[] = [
  { header: "Domain", accessor: (r) => r.domain },
  { header: "AI Visibility Score", accessor: (r) => r.aiVisibilityScore ?? "" },
  { header: "AI Requests 7d", accessor: (r) => r.totalRequests7d },
  { header: "Active AI Bots", accessor: (r) => r.activeBots },
  { header: "AI Overview Citation %", accessor: (r) => r.citationRatePct },
  { header: "Invisible to AI", accessor: (r) => (r.invisible ? "yes" : "no") },
  { header: "Search Clicks 7d", accessor: (r) => r.clicks7d },
];

const sampleAiSite: AiVisibilitySiteRow = {
  domain: "tigongolfcarts.com",
  aiVisibilityScore: 82,
  totalRequests7d: 1540,
  activeBots: 5,
  citationRatePct: 18,
  invisible: false,
  clicks7d: 320,
};

describe("AiSearch export guard", () => {
  describe("empty rows (no sites)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("ai-visibility", [], aiSearchColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("ai-visibility", [], aiSearchColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("ai-visibility", [], aiSearchColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: AiVisibilitySiteRow[] = [];
      const handleExport = makeHandleExport(
        "ai-visibility",
        () => rows,
        aiSearchColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (sites present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(exportToCsv("ai-visibility", [sampleAiSite], aiSearchColumns)).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("ai-visibility", [sampleAiSite], aiSearchColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleAiSite];
      const handleExport = makeHandleExport(
        "ai-visibility",
        () => rows,
        aiSearchColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("ai-visibility", [sampleAiSite], aiSearchColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe(
        "Domain,AI Visibility Score,AI Requests 7d,Active AI Bots,AI Overview Citation %,Invisible to AI,Search Clicks 7d",
      );
    });

    it("invisible:true renders as 'yes' for invisible sites", async () => {
      const row: AiVisibilitySiteRow = { ...sampleAiSite, invisible: true };
      exportToCsv("ai-visibility", [row], aiSearchColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[5]).toBe("yes");
    });

    it("invisible:false renders as 'no' for visible sites", async () => {
      exportToCsv("ai-visibility", [sampleAiSite], aiSearchColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[5]).toBe("no");
    });

    it("null aiVisibilityScore falls back to empty string", async () => {
      const row: AiVisibilitySiteRow = { ...sampleAiSite, aiVisibilityScore: null };
      exportToCsv("ai-visibility", [row], aiSearchColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("");
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportSov: mirrors ShareOfVoice.tsx sovEntities column
// spec exactly (Domain, Label, Is Us, Share of Voice %)
// ---------------------------------------------------------------------------

type SovEntityRow = {
  domain: string;
  label: string | null;
  isUs: boolean;
  sov: number;
};

const sovColumns: CsvColumn<SovEntityRow>[] = [
  { header: "Domain", accessor: (e) => e.domain },
  { header: "Label", accessor: (e) => e.label ?? "" },
  { header: "Is Us", accessor: (e) => (e.isUs ? "yes" : "no") },
  { header: "Share of Voice %", accessor: (e) => e.sov },
];

const sampleSovEntity: SovEntityRow = {
  domain: "tigongolfcarts.com",
  label: "Tigon Golf Carts",
  isUs: true,
  sov: 42.5,
};

describe("ShareOfVoice — handleExportSov export guard", () => {
  describe("empty rows (no SOV entities)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("share-of-voice-example.com", [], sovColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("share-of-voice-example.com", [], sovColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("share-of-voice-example.com", [], sovColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: SovEntityRow[] = [];
      const handleExport = makeHandleExport(
        "share-of-voice-example.com",
        () => rows,
        sovColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (SOV entities present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(exportToCsv("share-of-voice-example.com", [sampleSovEntity], sovColumns)).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("share-of-voice-example.com", [sampleSovEntity], sovColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleSovEntity];
      const handleExport = makeHandleExport(
        "share-of-voice-example.com",
        () => rows,
        sovColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("share-of-voice-example.com", [sampleSovEntity], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Domain,Label,Is Us,Share of Voice %");
    });

    it("isUs:true renders as 'yes' for our own domain", async () => {
      exportToCsv("share-of-voice-example.com", [sampleSovEntity], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("yes");
    });

    it("isUs:false renders as 'no' for competitor domains", async () => {
      const row: SovEntityRow = { ...sampleSovEntity, isUs: false };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("no");
    });

    it("null label falls back to empty string for unlabelled entries", async () => {
      const row: SovEntityRow = { ...sampleSovEntity, label: null };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("");
    });
  });

  // ---------------------------------------------------------------------------
  // Newline injection — Domain and Label columns
  //
  // A domain or label containing \n or \r\n must be wrapped in double-quotes
  // by escapeCell so it does NOT produce a phantom extra CSV row.
  // Total row count must equal header + N regardless of domain/label content.
  // ---------------------------------------------------------------------------
  describe("newline injection safety in Domain and Label columns (\\n and \\r\\n)", () => {
    it("a domain containing \\n is wrapped in double-quotes", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        domain: "tigongolfcarts.com\ninjected",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain('"tigongolfcarts.com\ninjected"');
    });

    it("a domain containing \\n does NOT split into extra rows", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        domain: "tigongolfcarts.com\ninjected",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + exactly 1 data row
      expect(lines).toHaveLength(2);
    });

    it("a domain containing \\r\\n is wrapped in double-quotes", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        domain: "tigongolfcarts.com\r\ninjected",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      expect(csv).toContain('"tigongolfcarts.com\r\ninjected"');
    });

    it("a domain containing \\r\\n does NOT split into extra logical rows", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        domain: "tigongolfcarts.com\r\ninjected",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const logicalRows = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(logicalRows).toHaveLength(2);
    });

    it("column index is stable (Label at index 1, Is Us at index 2) after a \\n domain", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        domain: "tigongolfcarts.com\ninjected",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Domain, Label, Is Us, Share of Voice % → 4 cells
      expect(cells).toHaveLength(4);
      expect(cells[0]).toBe("tigongolfcarts.com\ninjected");
      expect(cells[1]).toBe("Tigon Golf Carts");
      expect(cells[2]).toBe("yes");
    });

    it("a label containing \\n is wrapped in double-quotes", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        label: "Tigon Golf\nCarts",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain('"Tigon Golf\nCarts"');
    });

    it("a label containing \\n does NOT split into extra rows", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        label: "Tigon Golf\nCarts",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + exactly 1 data row
      expect(lines).toHaveLength(2);
    });

    it("a label containing \\r\\n is wrapped in double-quotes", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        label: "Tigon Golf\r\nCarts",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      expect(csv).toContain('"Tigon Golf\r\nCarts"');
    });

    it("a label containing \\r\\n does NOT split into extra logical rows", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        label: "Tigon Golf\r\nCarts",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const logicalRows = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(logicalRows).toHaveLength(2);
    });

    it("column index is stable (Is Us at index 2) after a \\n label", async () => {
      const row: SovEntityRow = {
        ...sampleSovEntity,
        label: "Tigon Golf\nCarts",
      };
      exportToCsv("share-of-voice-example.com", [row], sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Domain, Label, Is Us, Share of Voice % → 4 cells
      expect(cells).toHaveLength(4);
      expect(cells[1]).toBe("Tigon Golf\nCarts");
      expect(cells[2]).toBe("yes");
    });

    it("total row count equals header + N when multiple rows have \\n in domain or label", async () => {
      const rows: SovEntityRow[] = [
        { ...sampleSovEntity, domain: "tigon.com\nfoo" },
        { ...sampleSovEntity, label: "Competitor\nX" },
        { ...sampleSovEntity, domain: "plain.com" },
      ];
      exportToCsv("share-of-voice-example.com", rows, sovColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 3 data rows = 4 lines
      expect(lines).toHaveLength(1 + rows.length);
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportMovements: mirrors ShareOfVoice.tsx movements
// column spec exactly (Keyword, Our Previous Position, Our Current Position,
// Delta, Taken By)
// ---------------------------------------------------------------------------

type CompetitorMovementRow = {
  keyword: string;
  ourPreviousPosition: number | null;
  ourCurrentPosition: number | null;
  delta: number;
  takenByLabel: string | null;
  takenByDomain: string | null;
};

const movementsColumns: CsvColumn<CompetitorMovementRow>[] = [
  { header: "Keyword", accessor: (m) => m.keyword },
  { header: "Our Previous Position", accessor: (m) => m.ourPreviousPosition ?? "" },
  { header: "Our Current Position", accessor: (m) => m.ourCurrentPosition ?? "" },
  { header: "Delta", accessor: (m) => m.delta },
  { header: "Taken By", accessor: (m) => m.takenByLabel ?? m.takenByDomain ?? "" },
];

const sampleMovement: CompetitorMovementRow = {
  keyword: "golf carts for sale",
  ourPreviousPosition: 3,
  ourCurrentPosition: 5,
  delta: 2,
  takenByLabel: "Competitor A",
  takenByDomain: "competitora.com",
};

describe("ShareOfVoice — handleExportMovements export guard", () => {
  describe("empty rows (no movements)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("competitor-movements-week-example.com", [], movementsColumns)).toBe(
        false,
      );
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("competitor-movements-week-example.com", [], movementsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("competitor-movements-week-example.com", [], movementsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: CompetitorMovementRow[] = [];
      const handleExport = makeHandleExport(
        "competitor-movements-week-example.com",
        () => rows,
        movementsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (movements present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(
        exportToCsv("competitor-movements-week-example.com", [sampleMovement], movementsColumns),
      ).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("competitor-movements-week-example.com", [sampleMovement], movementsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleMovement];
      const handleExport = makeHandleExport(
        "competitor-movements-week-example.com",
        () => rows,
        movementsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("competitor-movements-week-example.com", [sampleMovement], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe(
        "Keyword,Our Previous Position,Our Current Position,Delta,Taken By",
      );
    });

    it("takenByLabel takes precedence over takenByDomain when both are set", async () => {
      exportToCsv("competitor-movements-week-example.com", [sampleMovement], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[4]).toBe("Competitor A");
    });

    it("falls back to takenByDomain when takenByLabel is null", async () => {
      const row: CompetitorMovementRow = { ...sampleMovement, takenByLabel: null };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[4]).toBe("competitora.com");
    });

    it("null ourPreviousPosition falls back to empty string", async () => {
      const row: CompetitorMovementRow = { ...sampleMovement, ourPreviousPosition: null };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("");
    });

    it("null ourCurrentPosition falls back to empty string", async () => {
      const row: CompetitorMovementRow = { ...sampleMovement, ourCurrentPosition: null };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("");
    });
  });

  // ---------------------------------------------------------------------------
  // Newline injection — Keyword column
  //
  // A keyword containing \n or \r\n must be wrapped in double-quotes by
  // escapeCell so it does NOT produce a phantom extra CSV row.
  // Total row count must equal header + N regardless of keyword content.
  // ---------------------------------------------------------------------------
  describe("keyword newline injection safety (\\n and \\r\\n)", () => {
    it("a keyword containing \\n is wrapped in double-quotes", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\n does not split into two CSV rows", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 1 data row = 2 lines total
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (Taken By at index 4) after a \\n keyword", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Keyword, Our Previous Position, Our Current Position, Delta, Taken By → 5 cells
      expect(cells).toHaveLength(5);
      expect(cells[0]).toBe("golf carts\nnear me");
      expect(cells[4]).toBe("Competitor A"); // Taken By still at correct index
    });

    it("a keyword containing \\r\\n is wrapped in double-quotes", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\r\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\r\\n does not split into two CSV rows", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\r\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const lines = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (Taken By at index 4) after a \\r\\n keyword", async () => {
      const row: CompetitorMovementRow = {
        ...sampleMovement,
        keyword: "golf carts\r\nnear me",
      };
      exportToCsv("competitor-movements-week-example.com", [row], movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const logicalRows = splitLogicalRows(csv);
      const cells = parseCsvRow(logicalRows[1]);
      expect(cells).toHaveLength(5);
      expect(cells[0]).toBe("golf carts\r\nnear me");
      expect(cells[4]).toBe("Competitor A"); // Taken By still at correct index
    });

    it("total row count equals header + N for multiple rows with \\n keywords", async () => {
      const rows: CompetitorMovementRow[] = [
        { ...sampleMovement, keyword: "golf carts\nnear me" },
        { ...sampleMovement, keyword: "electric\ngolf cart" },
        { ...sampleMovement, keyword: "plain keyword" },
      ];
      exportToCsv("competitor-movements-week-example.com", rows, movementsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 3 data rows = 4 lines
      expect(lines).toHaveLength(4);
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportKeywords: mirrors the priority-keywords export in
// ShareOfVoice.tsx (columns: Keyword, Source, Added At).
//
// handleExportKeywords follows the standard toast-guard pattern:
//   const downloaded = exportToCsv(...);
//   if (!downloaded) toast({ title: "Nothing to export", ... });
// ---------------------------------------------------------------------------

type PriorityKeywordRow = {
  id: number;
  websiteId: number;
  keyword: string;
  source: "manual" | "promoted";
  createdAt: string;
};

const priorityKeywordsColumns: CsvColumn<PriorityKeywordRow>[] = [
  { header: "Keyword", accessor: (k) => k.keyword },
  { header: "Source", accessor: (k) => k.source },
  { header: "Added At", accessor: (k) => k.createdAt },
];

const samplePriorityKeyword: PriorityKeywordRow = {
  id: 1,
  websiteId: 42,
  keyword: "golf carts for sale",
  source: "manual",
  createdAt: "2026-06-01T10:00:00Z",
};

describe("ShareOfVoice — handleExportKeywords export guard (priority keywords)", () => {
  describe("empty rows (no keywords added yet)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("priority-keywords-42.csv", [], priorityKeywordsColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("priority-keywords-42.csv", [], priorityKeywordsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("priority-keywords-42.csv", [], priorityKeywordsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when keyword list is empty", () => {
      const mockToast = vi.fn();
      const handleExport = makeHandleExport(
        "priority-keywords-42.csv",
        () => [],
        priorityKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (keywords present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(
        exportToCsv("priority-keywords-42.csv", [samplePriorityKeyword], priorityKeywordsColumns),
      ).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("priority-keywords-42.csv", [samplePriorityKeyword], priorityKeywordsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("no toast fires and CSV downloads when keyword list is non-empty", () => {
      const mockToast = vi.fn();
      const handleExport = makeHandleExport(
        "priority-keywords-42.csv",
        () => [samplePriorityKeyword],
        priorityKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
      expect(capturedBlob).not.toBeNull();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv("priority-keywords-42.csv", [samplePriorityKeyword], priorityKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Keyword,Source,Added At");
    });

    it("source value is written as-is (manual / promoted)", async () => {
      const promoted: PriorityKeywordRow = { ...samplePriorityKeyword, source: "promoted" };
      exportToCsv("priority-keywords-42.csv", [promoted], priorityKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("promoted");
    });

    it("Added At column contains the ISO createdAt string", async () => {
      exportToCsv("priority-keywords-42.csv", [samplePriorityKeyword], priorityKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("2026-06-01T10:00:00Z");
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportCompetitorKeywords: mirrors the per-competitor
// keyword breakdown export (columns: Keyword, <Competitor> Position,
// Our Position, Gap, SERP Features Held).
// ---------------------------------------------------------------------------

type CompetitorKeywordRow = {
  keywordId: number;
  keyword: string;
  theirPosition: number;
  ourPosition: number | null;
  delta: number | null;
  features: string[];
};

// The dynamic header "<Competitor> Position" is generated at runtime from the
// competitor label/domain. In tests we use a fixed label "Acme Golf".
const competitorKeywordsColumns: CsvColumn<CompetitorKeywordRow>[] = [
  { header: "Keyword", accessor: (r) => r.keyword },
  { header: "Acme Golf Position", accessor: (r) => r.theirPosition },
  { header: "Our Position", accessor: (r) => r.ourPosition ?? "Not ranking" },
  { header: "Gap", accessor: (r) => r.delta ?? "" },
  { header: "SERP Features Held", accessor: (r) => r.features.join("; ") },
];

const sampleCompetitorKeyword: CompetitorKeywordRow = {
  keywordId: 10,
  keyword: "electric golf cart",
  theirPosition: 2,
  ourPosition: 7,
  delta: 5,
  features: ["local_pack", "image_pack"],
};

describe("ShareOfVoice — handleExportCompetitorKeywords export guard", () => {
  describe("empty rows (no keywords match filters)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("site-vs-acme-ranks_for", [], competitorKeywordsColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("site-vs-acme-ranks_for", [], competitorKeywordsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("site-vs-acme-ranks_for", [], competitorKeywordsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: CompetitorKeywordRow[] = [];
      const handleExport = makeHandleExport(
        "site-vs-acme-ranks_for",
        () => rows,
        competitorKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (keywords present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(
        exportToCsv("site-vs-acme-ranks_for", [sampleCompetitorKeyword], competitorKeywordsColumns),
      ).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("site-vs-acme-ranks_for", [sampleCompetitorKeyword], competitorKeywordsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleCompetitorKeyword];
      const handleExport = makeHandleExport(
        "site-vs-acme-ranks_for",
        () => rows,
        competitorKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers (with dynamic competitor label)", async () => {
      exportToCsv("site-vs-acme-ranks_for", [sampleCompetitorKeyword], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe(
        "Keyword,Acme Golf Position,Our Position,Gap,SERP Features Held",
      );
    });

    it("null ourPosition falls back to 'Not ranking'", async () => {
      const row: CompetitorKeywordRow = { ...sampleCompetitorKeyword, ourPosition: null, delta: null };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("Not ranking");
    });

    it("null delta falls back to empty string", async () => {
      const row: CompetitorKeywordRow = { ...sampleCompetitorKeyword, ourPosition: null, delta: null };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[3]).toBe("");
    });

    it("multiple SERP features are joined with semicolons", async () => {
      exportToCsv("site-vs-acme-ranks_for", [sampleCompetitorKeyword], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine).toContain("local_pack; image_pack");
    });

    it("empty features array produces empty string in SERP Features Held column", async () => {
      const row: CompetitorKeywordRow = { ...sampleCompetitorKeyword, features: [] };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[4]).toBe("");
    });
  });

  // ---------------------------------------------------------------------------
  // Newline injection — Keyword column
  //
  // A keyword containing \n or \r\n must be wrapped in double-quotes by
  // escapeCell so it does NOT produce a phantom extra CSV row.
  // Total row count must equal header + N regardless of keyword content.
  // ---------------------------------------------------------------------------
  describe("keyword newline injection safety (\\n and \\r\\n)", () => {
    it("a keyword containing \\n is wrapped in double-quotes", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\n does not split into two CSV rows", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 1 data row = 2 lines total
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (SERP Features at index 4) after a \\n keyword", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Keyword, Acme Golf Position, Our Position, Gap, SERP Features Held → 5 cells
      expect(cells).toHaveLength(5);
      expect(cells[0]).toBe("electric golf\ncart");
      expect(cells[4]).toBe("local_pack; image_pack"); // SERP Features still at correct index
    });

    it("a keyword containing \\r\\n is wrapped in double-quotes", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\r\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\r\\n does not split into two CSV rows", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\r\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const lines = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (SERP Features at index 4) after a \\r\\n keyword", async () => {
      const row: CompetitorKeywordRow = {
        ...sampleCompetitorKeyword,
        keyword: "electric golf\r\ncart",
      };
      exportToCsv("site-vs-acme-ranks_for", [row], competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const logicalRows = splitLogicalRows(csv);
      const cells = parseCsvRow(logicalRows[1]);
      expect(cells).toHaveLength(5);
      expect(cells[0]).toBe("electric golf\r\ncart");
      expect(cells[4]).toBe("local_pack; image_pack"); // SERP Features still at correct index
    });

    it("total row count equals header + N for multiple rows with \\n keywords", async () => {
      const rows: CompetitorKeywordRow[] = [
        { ...sampleCompetitorKeyword, keyword: "electric golf\ncart" },
        { ...sampleCompetitorKeyword, keyword: "used\ngolf carts" },
        { ...sampleCompetitorKeyword, keyword: "plain keyword" },
      ];
      exportToCsv("site-vs-acme-ranks_for", rows, competitorKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 3 data rows = 4 lines
      expect(lines).toHaveLength(4);
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportProfileKeywords: mirrors the full competitor
// keyword-profile export (columns: Keyword, Position, Search Volume, CPC,
// Competition, URL, Already Tracked).
// ---------------------------------------------------------------------------

type CompetitorRankedKeywordRow = {
  keyword: string;
  position: number | null;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  url: string | null;
  isTracked: boolean;
};

const profileKeywordsColumns: CsvColumn<CompetitorRankedKeywordRow>[] = [
  { header: "Keyword", accessor: (r) => r.keyword },
  { header: "Position", accessor: (r) => r.position ?? "" },
  { header: "Search Volume", accessor: (r) => r.searchVolume ?? "" },
  { header: "CPC", accessor: (r) => r.cpc ?? "" },
  { header: "Competition", accessor: (r) => r.competition ?? "" },
  { header: "URL", accessor: (r) => r.url ?? "" },
  { header: "Already Tracked", accessor: (r) => (r.isTracked ? "yes" : "no") },
];

const sampleProfileKeyword: CompetitorRankedKeywordRow = {
  keyword: "best electric golf cart",
  position: 4,
  searchVolume: 8100,
  cpc: 1.45,
  competition: 0.62,
  url: "https://acmegolf.com/electric",
  isTracked: false,
};

describe("ShareOfVoice — handleExportProfileKeywords export guard (full keyword profile)", () => {
  describe("empty rows (no profile keywords match filters)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("site-vs-acme-full-keyword-profile", [], profileKeywordsColumns)).toBe(
        false,
      );
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("site-vs-acme-full-keyword-profile", [], profileKeywordsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("site-vs-acme-full-keyword-profile", [], profileKeywordsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: CompetitorRankedKeywordRow[] = [];
      const handleExport = makeHandleExport(
        "site-vs-acme-full-keyword-profile",
        () => rows,
        profileKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (profile keywords present)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(
        exportToCsv(
          "site-vs-acme-full-keyword-profile",
          [sampleProfileKeyword],
          profileKeywordsColumns,
        ),
      ).toBe(true);
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv(
        "site-vs-acme-full-keyword-profile",
        [sampleProfileKeyword],
        profileKeywordsColumns,
      );
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleProfileKeyword];
      const handleExport = makeHandleExport(
        "site-vs-acme-full-keyword-profile",
        () => rows,
        profileKeywordsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers", async () => {
      exportToCsv(
        "site-vs-acme-full-keyword-profile",
        [sampleProfileKeyword],
        profileKeywordsColumns,
      );
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe(
        "Keyword,Position,Search Volume,CPC,Competition,URL,Already Tracked",
      );
    });

    it("isTracked:true renders as 'yes' for already-tracked keywords", async () => {
      const row: CompetitorRankedKeywordRow = { ...sampleProfileKeyword, isTracked: true };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[6]).toBe("yes");
    });

    it("isTracked:false renders as 'no' for untracked keywords", async () => {
      exportToCsv(
        "site-vs-acme-full-keyword-profile",
        [sampleProfileKeyword],
        profileKeywordsColumns,
      );
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[6]).toBe("no");
    });

    it("null position falls back to empty string", async () => {
      const row: CompetitorRankedKeywordRow = { ...sampleProfileKeyword, position: null };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("");
    });

    it("null searchVolume falls back to empty string", async () => {
      const row: CompetitorRankedKeywordRow = { ...sampleProfileKeyword, searchVolume: null };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe("");
    });

    it("null url falls back to empty string for keywords without a ranking URL", async () => {
      const row: CompetitorRankedKeywordRow = { ...sampleProfileKeyword, url: null };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[5]).toBe("");
    });
  });

  // ---------------------------------------------------------------------------
  // Newline injection — Keyword column
  //
  // A keyword containing \n or \r\n must be wrapped in double-quotes by
  // escapeCell so it does NOT produce a phantom extra CSV row.
  // Total row count must equal header + N regardless of keyword content.
  // ---------------------------------------------------------------------------
  describe("keyword newline injection safety (\\n and \\r\\n)", () => {
    it("a keyword containing \\n is wrapped in double-quotes", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\n does not split into two CSV rows", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 1 data row = 2 lines total
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (Already Tracked at index 6) after a \\n keyword", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Keyword, Position, Search Volume, CPC, Competition, URL, Already Tracked → 7 cells
      expect(cells).toHaveLength(7);
      expect(cells[0]).toBe("best electric\ngolf cart");
      expect(cells[6]).toBe("no"); // Already Tracked still at correct index
    });

    it("a keyword containing \\r\\n is wrapped in double-quotes", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\r\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\r\\n does not split into two CSV rows", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\r\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const lines = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(lines).toHaveLength(2);
    });

    it("column index is stable (Already Tracked at index 6) after a \\r\\n keyword", async () => {
      const row: CompetitorRankedKeywordRow = {
        ...sampleProfileKeyword,
        keyword: "best electric\r\ngolf cart",
      };
      exportToCsv("site-vs-acme-full-keyword-profile", [row], profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const logicalRows = splitLogicalRows(csv);
      const cells = parseCsvRow(logicalRows[1]);
      expect(cells).toHaveLength(7);
      expect(cells[0]).toBe("best electric\r\ngolf cart");
      expect(cells[6]).toBe("no"); // Already Tracked still at correct index
    });

    it("total row count equals header + N for multiple rows with \\n keywords", async () => {
      const rows: CompetitorRankedKeywordRow[] = [
        { ...sampleProfileKeyword, keyword: "best electric\ngolf cart" },
        { ...sampleProfileKeyword, keyword: "used\ngolf carts for sale" },
        { ...sampleProfileKeyword, keyword: "plain keyword" },
      ];
      exportToCsv("site-vs-acme-full-keyword-profile", rows, profileKeywordsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 3 data rows = 4 lines
      expect(lines).toHaveLength(4);
    });
  });
});

// ---------------------------------------------------------------------------
// ShareOfVoice — handleExportRankings: mirrors the keyword-rankings grid export
// in ShareOfVoice.tsx.
//
// Column spec (wide CSV): Keyword, <one column per competitor domain>, Our Position
//
// The competitor columns are dynamic: one per non-us entity in rankings.entities.
// In tests we fix the competitor set to ["competitora.com", "competitorb.com"].
// ---------------------------------------------------------------------------

type KeywordRankingRow = {
  keyword: string;
  positions: Record<string, number | undefined>;
  ourPosition: number | null;
};

// Fixed competitor domains used in all tests below (mirrors runtime dynamic build).
const rankingCompetitors = ["competitora.com", "competitorb.com"];

const rankingsColumns: CsvColumn<KeywordRankingRow>[] = [
  { header: "Keyword", accessor: (r) => r.keyword },
  ...rankingCompetitors.map((domain) => ({
    header: domain,
    accessor: (r: KeywordRankingRow) => r.positions[domain] ?? "",
  })),
  { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
];

const sampleRankingRow: KeywordRankingRow = {
  keyword: "golf carts for sale",
  positions: { "competitora.com": 2, "competitorb.com": 5 },
  ourPosition: 4,
};

describe("ShareOfVoice — handleExportRankings export guard (keyword-rankings grid)", () => {
  describe("empty rows (no keywords are tracked)", () => {
    it("exportToCsv returns false when rows is empty", () => {
      expect(exportToCsv("keyword-rankings-example.com", [], rankingsColumns)).toBe(false);
    });

    it("no Blob is created when rows is empty", () => {
      exportToCsv("keyword-rankings-example.com", [], rankingsColumns);
      expect(capturedBlob).toBeNull();
    });

    it("URL.createObjectURL is NOT called when rows is empty", () => {
      const createObjectURL = vi.fn();
      vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
      exportToCsv("keyword-rankings-example.com", [], rankingsColumns);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("toast 'Nothing to export' fires when rows is empty", () => {
      const mockToast = vi.fn();
      const rows: KeywordRankingRow[] = [];
      const handleExport = makeHandleExport(
        "keyword-rankings-example.com",
        () => rows,
        rankingsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });
  });

  describe("non-empty rows (keywords are tracked)", () => {
    it("exportToCsv returns true when rows has data", () => {
      expect(exportToCsv("keyword-rankings-example.com", [sampleRankingRow], rankingsColumns)).toBe(
        true,
      );
    });

    it("a Blob is created when rows has data", () => {
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], rankingsColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("toast 'Nothing to export' does NOT fire when rows has data", () => {
      const mockToast = vi.fn();
      const rows = [sampleRankingRow];
      const handleExport = makeHandleExport(
        "keyword-rankings-example.com",
        () => rows,
        rankingsColumns,
        mockToast,
      );

      handleExport();

      expect(mockToast).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // Zero-competitors case
  // When rankings.entities has no non-us entries the dynamic spread produces no
  // columns between Keyword and Our Position. The header must be exactly
  // "Keyword,Our Position" — no trailing commas, no phantom separators.
  // ---------------------------------------------------------------------------
  describe("zero competitors (no competitor entities configured)", () => {
    // Build the columns exactly as handleExportRankings does when entities is []:
    //   const competitorEntities = (rankings?.entities ?? []).filter((e) => !e.isUs);
    //   columns = [{ header: "Keyword" }, ...competitorEntities.map(...), { header: "Our Position" }]
    const zeroCompetitorColumns: CsvColumn<KeywordRankingRow>[] = [
      { header: "Keyword", accessor: (r) => r.keyword },
      // No competitor spread — entities is empty
      { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
    ];

    const rowWithPosition: KeywordRankingRow = {
      keyword: "golf cart batteries",
      positions: {},
      ourPosition: 7,
    };

    const rowNullPosition: KeywordRankingRow = {
      keyword: "golf cart rentals",
      positions: {},
      ourPosition: null,
    };

    it("header is exactly 'Keyword,Our Position' with no extra commas", async () => {
      exportToCsv("keyword-rankings-example.com", [rowWithPosition], zeroCompetitorColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Keyword,Our Position");
    });

    it("header has exactly 2 columns (no phantom separators)", async () => {
      exportToCsv("keyword-rankings-example.com", [rowWithPosition], zeroCompetitorColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headers = csv.split("\r\n")[0].split(",");
      expect(headers).toHaveLength(2);
    });

    it("a row with ourPosition set exports correctly", async () => {
      exportToCsv("keyword-rankings-example.com", [rowWithPosition], zeroCompetitorColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[0]).toBe("golf cart batteries");
      expect(cells[1]).toBe("7");
    });

    it("a row with ourPosition null exports cleanly (no throw, position cell is empty string)", async () => {
      exportToCsv("keyword-rankings-example.com", [rowNullPosition], zeroCompetitorColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[0]).toBe("golf cart rentals");
      expect(cells[1]).toBe("");
    });

    it("exportToCsv returns true (does not bail out) when rows are present but competitors are absent", () => {
      expect(
        exportToCsv("keyword-rankings-example.com", [rowWithPosition], zeroCompetitorColumns),
      ).toBe(true);
    });

    it("a Blob is still created when there are no competitors", () => {
      exportToCsv("keyword-rankings-example.com", [rowWithPosition], zeroCompetitorColumns);
      expect(capturedBlob).not.toBeNull();
    });

    it("mixed rows (some null ourPosition, some not) all export without error", async () => {
      exportToCsv(
        "keyword-rankings-example.com",
        [rowWithPosition, rowNullPosition],
        zeroCompetitorColumns,
      );
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 2 data rows
      expect(lines).toHaveLength(3);
      // each line must have exactly 2 comma-separated fields
      for (const line of lines.slice(1)) {
        expect(line.split(",")).toHaveLength(2);
      }
    });
  });

  describe("column spec", () => {
    it("produces the correct CSV headers (Keyword, competitor columns, Our Position)", async () => {
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toBe("Keyword,competitora.com,competitorb.com,Our Position");
    });

    it("competitor positions are written as numeric values when present", async () => {
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[1]).toBe("2"); // competitora.com position
      expect(cells[2]).toBe("5"); // competitorb.com position
    });

    it("missing competitor position falls back to empty string", async () => {
      const row: KeywordRankingRow = {
        keyword: "electric golf cart",
        positions: { "competitora.com": 3 }, // competitorb.com not ranking
        ourPosition: 8,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[2]).toBe(""); // competitorb.com absent → empty
    });

    it("null ourPosition falls back to empty string", async () => {
      const row: KeywordRankingRow = { ...sampleRankingRow, ourPosition: null };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = csv.split("\r\n")[1].split(",");
      expect(cells[3]).toBe(""); // Our Position column
    });

    it("Our Position column is always the last column", async () => {
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headers = csv.split("\r\n")[0].split(",");
      expect(headers[headers.length - 1]).toBe("Our Position");
    });
  });

  // ---------------------------------------------------------------------------
  // Keyword special-character safety
  //
  // Keywords containing commas or double-quotes must be RFC 4180-quoted so they
  // don't corrupt column boundaries or escape the cell. The "Our Position"
  // column index must remain stable regardless of keyword content.
  // ---------------------------------------------------------------------------

  describe("keyword special characters (comma, quote injection safety)", () => {
    it("a keyword containing a comma is wrapped in double-quotes", async () => {
      const row: KeywordRankingRow = {
        keyword: "buy, sell golf carts",
        positions: { "competitora.com": 3, "competitorb.com": 7 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"buy, sell golf carts"')).toBe(true);
    });

    it("a keyword containing a comma does not corrupt the column count", async () => {
      const row: KeywordRankingRow = {
        keyword: "buy, sell golf carts",
        positions: { "competitora.com": 3, "competitorb.com": 7 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Keyword, competitora.com, competitorb.com, Our Position → 4 cells
      expect(cells).toHaveLength(4);
    });

    it("Our Position column is still at index 3 after a comma-containing keyword", async () => {
      const row: KeywordRankingRow = {
        keyword: "buy, sell golf carts",
        positions: { "competitora.com": 3, "competitorb.com": 7 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      expect(cells[0]).toBe("buy, sell golf carts");
      expect(cells[3]).toBe("5"); // Our Position at the correct index
    });

    it("a keyword containing a double-quote is escaped (doubled) and wrapped in double-quotes", async () => {
      const row: KeywordRankingRow = {
        keyword: 'best "electric" golf cart',
        positions: { "competitora.com": 1, "competitorb.com": 4 },
        ourPosition: 9,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      // escapeCell wraps in quotes and doubles internal quotes
      expect(dataLine.startsWith('"best ""electric"" golf cart"')).toBe(true);
    });

    it("a keyword containing a double-quote round-trips correctly via the CSV parser", async () => {
      const row: KeywordRankingRow = {
        keyword: 'best "electric" golf cart',
        positions: { "competitora.com": 1, "competitorb.com": 4 },
        ourPosition: 9,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      expect(cells[0]).toBe('best "electric" golf cart');
      expect(cells[3]).toBe("9"); // Our Position still at index 3
    });

    it("a keyword containing both a comma and a double-quote is handled correctly", async () => {
      const row: KeywordRankingRow = {
        keyword: '"best", electric golf cart',
        positions: { "competitora.com": 2, "competitorb.com": 6 },
        ourPosition: 3,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      expect(cells[0]).toBe('"best", electric golf cart');
      expect(cells).toHaveLength(4);
      expect(cells[3]).toBe("3"); // Our Position still at index 3
    });

    it("a plain keyword (no special chars) is not unnecessarily quoted", async () => {
      const row: KeywordRankingRow = {
        keyword: "electric golf cart",
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition: 2,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      // Plain keyword cell must not be wrapped in quotes
      expect(dataLine.startsWith('"')).toBe(false);
      expect(dataLine.startsWith("electric golf cart,")).toBe(true);
    });

    // -------------------------------------------------------------------------
    // Newline injection tests
    //
    // A keyword containing \n or \r\n must be wrapped in double-quotes by
    // escapeCell so that it does NOT produce a phantom extra CSV row.
    // The CSV must have exactly header + N rows regardless of keyword content.
    // -------------------------------------------------------------------------

    it("a keyword containing \\n is wrapped in double-quotes", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 6 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\n does not split into two CSV rows", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 6 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Split on \r\n (the row separator used by exportToCsv)
      const lines = csv.split("\r\n").filter(Boolean);
      // Must be exactly header + 1 data row = 2 lines total
      expect(lines).toHaveLength(2);
    });

    it("Our Position column is still at the correct index after a \\n keyword", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 6 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      const cells = parseCsvRow(dataLine);
      // Keyword, competitora.com, competitorb.com, Our Position → 4 cells
      expect(cells).toHaveLength(4);
      expect(cells[0]).toBe("golf carts\nnear me");
      expect(cells[3]).toBe("4"); // Our Position at the correct index
    });

    it("a keyword containing \\r\\n is wrapped in double-quotes", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\r\nnear me",
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition: 7,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\r\\n does not split into two CSV rows", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\r\nnear me",
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition: 7,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split inside
      // the quoted cell and falsely report 3 lines.
      const lines = splitLogicalRows(csv);
      // Must be exactly header + 1 data row = 2 logical rows
      expect(lines).toHaveLength(2);
    });

    it("Our Position column is still at the correct index after a \\r\\n keyword", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\r\nnear me",
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition: 7,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter to extract the first data row correctly.
      const logicalRows = splitLogicalRows(csv);
      const dataLine = logicalRows[1];
      const cells = parseCsvRow(dataLine);
      expect(cells).toHaveLength(4);
      expect(cells[0]).toBe("golf carts\r\nnear me");
      expect(cells[3]).toBe("7"); // Our Position at the correct index
    });

    it("total row count equals header + N for multiple rows with \\n keywords", async () => {
      const rows: KeywordRankingRow[] = [
        {
          keyword: "golf carts\nnear me",
          positions: { "competitora.com": 2, "competitorb.com": 6 },
          ourPosition: 4,
        },
        {
          keyword: "electric\ngolf cart",
          positions: { "competitora.com": 1, "competitorb.com": 5 },
          ourPosition: 3,
        },
        {
          keyword: "plain keyword",
          positions: { "competitora.com": 4, "competitorb.com": 8 },
          ourPosition: 6,
        },
      ];
      exportToCsv("keyword-rankings-example.com", rows, rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // Must be exactly header + 3 data rows = 4 lines
      expect(lines).toHaveLength(4);
    });
  });

  // ---------------------------------------------------------------------------
  // Formula-injection safety
  //
  // Keywords that start with =, +, -, or @ are treated as formula triggers by
  // spreadsheet software (Excel, Google Sheets). escapeCell() prepends a single-
  // quote to neutralise them. These tests confirm the guard is active in the
  // rankings export and that the "Our Position" column index stays stable.
  // ---------------------------------------------------------------------------

  describe("formula-injection safety (keywords starting with =, +, -, @)", () => {
    // Helper: export one row and return the parsed cells from the data line.
    async function exportAndParseCells(keyword: string, ourPosition: number): Promise<string[]> {
      const row: KeywordRankingRow = {
        keyword,
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition,
      };
      exportToCsv("keyword-rankings-example.com", [row], rankingsColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      return parseCsvRow(csv.split("\r\n")[1]);
    }

    it("a keyword starting with = is prefixed with a single-quote", async () => {
      const cells = await exportAndParseCells("=CMD|' /C calc'!A0", 4);
      expect(cells[0]).toBe("'=CMD|' /C calc'!A0");
    });

    it("a keyword starting with + is prefixed with a single-quote", async () => {
      const cells = await exportAndParseCells("+SUM(A1)", 4);
      expect(cells[0]).toBe("'+SUM(A1)");
    });

    it("a keyword starting with - is prefixed with a single-quote", async () => {
      const cells = await exportAndParseCells("-2+3", 4);
      expect(cells[0]).toBe("'-2+3");
    });

    it("a keyword starting with @ is prefixed with a single-quote", async () => {
      const cells = await exportAndParseCells("@SUM(1+1)*cmd|' /C calc'!A0", 4);
      expect(cells[0]).toBe("'@SUM(1+1)*cmd|' /C calc'!A0");
    });

    it("Our Position column index is stable (index 3) after an =-prefixed keyword", async () => {
      const cells = await exportAndParseCells("=HYPERLINK(\"http://evil.com\")", 7);
      // Keyword, competitora.com, competitorb.com, Our Position → 4 cells
      expect(cells).toHaveLength(4);
      expect(cells[3]).toBe("7");
    });

    it("Our Position column index is stable (index 3) after a +-prefixed keyword", async () => {
      const cells = await exportAndParseCells("+1234", 2);
      expect(cells).toHaveLength(4);
      expect(cells[3]).toBe("2");
    });

    it("Our Position column index is stable (index 3) after a --prefixed keyword", async () => {
      const cells = await exportAndParseCells("-electric golf cart", 9);
      expect(cells).toHaveLength(4);
      expect(cells[3]).toBe("9");
    });

    it("Our Position column index is stable (index 3) after an @-prefixed keyword", async () => {
      const cells = await exportAndParseCells("@brand keyword", 1);
      expect(cells).toHaveLength(4);
      expect(cells[3]).toBe("1");
    });

    it("a neutralised keyword cell does not start with the dangerous trigger character", async () => {
      for (const trigger of ["=", "+", "-", "@"]) {
        const cells = await exportAndParseCells(`${trigger}dangerous`, 5);
        // The cell value starts with ' (single-quote), not the trigger
        expect(cells[0].startsWith("'")).toBe(true);
        expect(cells[0].startsWith(trigger)).toBe(false);
        setupDomStubs(); // reset captured blob between iterations
      }
    });

    it("a keyword that does NOT start with a trigger is not needlessly prefixed", async () => {
      const cells = await exportAndParseCells("golf cart batteries", 3);
      expect(cells[0]).toBe("golf cart batteries");
      expect(cells[0].startsWith("'")).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Competitor header special characters
  //
  // handleExportRankings uses `e.label || e.domain` as the header for each
  // competitor column. If that string contains a comma or double-quote it must
  // be RFC 4180-quoted so it doesn't corrupt column boundaries.
  //
  // parseCsvRow is defined above in this describe block's scope and is reused
  // here to verify round-trip correctness.
  // ---------------------------------------------------------------------------
  describe("competitor header special characters (comma, quote injection safety)", () => {
    it("a competitor label containing a comma is quoted in the header row", async () => {
      // Mirrors what handleExportRankings produces when e.label = "Acme, Golf Co"
      const commaLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: "Acme, Golf Co", accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], commaLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      // The comma-containing label must be RFC 4180-quoted
      expect(headerLine).toContain('"Acme, Golf Co"');
    });

    it("a competitor label containing a comma does not corrupt the header column count", async () => {
      const commaLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: "Acme, Golf Co", accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], commaLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180 parser so the quoted cell is counted as one column
      const headerCells = parseCsvRow(csv.split("\r\n")[0]);
      // Keyword + "Acme, Golf Co" + Our Position = 3 columns
      expect(headerCells).toHaveLength(3);
      expect(headerCells[1]).toBe("Acme, Golf Co");
      expect(headerCells[2]).toBe("Our Position");
    });

    it("Our Position header is still the last column when a competitor label has a comma", async () => {
      const commaLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: "Acme, Golf Co", accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], commaLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerCells = parseCsvRow(csv.split("\r\n")[0]);
      expect(headerCells[headerCells.length - 1]).toBe("Our Position");
    });

    it("a competitor label containing a double-quote is escaped (doubled) in the header", async () => {
      // Mirrors what handleExportRankings produces when e.label = 'Acme "Golf" Co'
      const quoteLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: 'Acme "Golf" Co', accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], quoteLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      // Internal quotes must be doubled and the whole cell wrapped in quotes
      expect(headerLine).toContain('"Acme ""Golf"" Co"');
    });

    it("a competitor label with a double-quote round-trips correctly via the CSV parser", async () => {
      const quoteLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: 'Acme "Golf" Co', accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], quoteLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerCells = parseCsvRow(csv.split("\r\n")[0]);
      // Keyword + 'Acme "Golf" Co' + Our Position = 3 columns
      expect(headerCells).toHaveLength(3);
      expect(headerCells[1]).toBe('Acme "Golf" Co');
    });

    it("Our Position header is still the last column when a competitor label has a double-quote", async () => {
      const quoteLabelColumns: CsvColumn<KeywordRankingRow>[] = [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: 'Acme "Golf" Co', accessor: (r) => r.positions["competitora.com"] ?? "" },
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ];
      exportToCsv("keyword-rankings-example.com", [sampleRankingRow], quoteLabelColumns);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerCells = parseCsvRow(csv.split("\r\n")[0]);
      expect(headerCells[headerCells.length - 1]).toBe("Our Position");
    });
  });
});

// ---------------------------------------------------------------------------
// Rankings — handleExportRankings
//
// handleExportRankings (ShareOfVoice.tsx) exports:
//   Keyword | <e.label || e.domain per non-us entity> | Our Position
//
// "Domain" in the task refers to the competitor domain used as a column header
// (e.label || e.domain). A competitor domain or a keyword containing a literal
// \n or \r\n would produce phantom extra rows or corrupt the header row.
//
// escapeCell() wraps any value that contains \n or \r in double-quotes so the
// embedded newline stays inside the cell and does NOT become a row boundary.
// These tests confirm that guard is active for both the keyword data column
// and the competitor-domain column header, using the exact column construction
// from handleExportRankings.
// ---------------------------------------------------------------------------

// Competitor entity shape (mirrors the non-us entries from rankings.entities)
type CompetitorEntity = { domain: string; label: string | null };

// Build columns exactly as handleExportRankings does at runtime.
function buildRankingsColumns(
  competitors: CompetitorEntity[],
): CsvColumn<KeywordRankingRow>[] {
  return [
    { header: "Keyword", accessor: (r) => r.keyword },
    ...competitors.map((e) => ({
      header: e.label || e.domain,
      accessor: (r: KeywordRankingRow) => r.positions[e.domain] ?? "",
    })),
    { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
  ];
}

describe("Rankings — handleExportRankings", () => {
  // -------------------------------------------------------------------------
  // Keyword column — newline injection in the data cell
  //
  // These use the exact column construction (buildRankingsColumns) so a
  // regression in the real handler would be caught here.
  // -------------------------------------------------------------------------
  describe("newline injection safety in Keyword column", () => {
    const competitors: CompetitorEntity[] = [
      { domain: "competitora.com", label: "Competitor A" },
      { domain: "competitorb.com", label: null },
    ];
    const cols = buildRankingsColumns(competitors);

    it("a keyword containing \\n is quoted and does NOT produce more than one data row", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 5 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + exactly 1 data row = 2 lines
      expect(lines).toHaveLength(2);
    });

    it("a keyword containing \\n is wrapped in double-quotes", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 5 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const dataLine = csv.split("\r\n")[1];
      expect(dataLine.startsWith('"')).toBe(true);
    });

    it("a keyword containing \\r\\n is quoted and does NOT produce more than one logical row", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\r\nnear me",
        positions: { "competitora.com": 1, "competitorb.com": 3 },
        ourPosition: 7,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split
      // inside the quoted cell and falsely report 3 lines.
      const logicalRows = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(logicalRows).toHaveLength(2);
    });

    it("Our Position column index is stable after a \\n keyword", async () => {
      const row: KeywordRankingRow = {
        keyword: "golf carts\nnear me",
        positions: { "competitora.com": 2, "competitorb.com": 5 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const cells = parseCsvRow(csv.split("\r\n")[1]);
      // Keyword + 2 competitor cols + Our Position = 4 cells
      expect(cells).toHaveLength(4);
      expect(cells[0]).toBe("golf carts\nnear me");
      expect(cells[3]).toBe("4"); // Our Position still last
    });

    it("total row count equals header + N for multiple rows with \\n in keyword", async () => {
      const rows: KeywordRankingRow[] = [
        { keyword: "golf carts\nnear me", positions: { "competitora.com": 2, "competitorb.com": 6 }, ourPosition: 4 },
        { keyword: "electric\ngolf cart", positions: { "competitora.com": 1, "competitorb.com": 5 }, ourPosition: 3 },
        { keyword: "plain keyword", positions: { "competitora.com": 4, "competitorb.com": 8 }, ourPosition: 6 },
      ];
      exportToCsv("keyword-rankings-example.com", rows, cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + 3 data rows = 4 lines
      expect(lines).toHaveLength(1 + rows.length);
    });
  });

  // -------------------------------------------------------------------------
  // Domain column header — newline injection in the competitor header cell
  //
  // handleExportRankings uses e.label || e.domain as the column header for
  // each competitor. If that value contains \n or \r\n it must be quoted so
  // it does NOT corrupt the header row or produce a phantom row.
  // -------------------------------------------------------------------------
  describe("newline injection safety in competitor domain/label column header", () => {
    it("a competitor domain containing \\n is quoted in the header", async () => {
      const competitors: CompetitorEntity[] = [
        { domain: "bad\ndomain.com", label: null },
      ];
      const cols = buildRankingsColumns(competitors);
      const row: KeywordRankingRow = {
        keyword: "golf carts for sale",
        positions: { "bad\ndomain.com": 3 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerLine = csv.split("\r\n")[0];
      expect(headerLine).toContain('"bad\ndomain.com"');
    });

    it("a competitor domain containing \\n does NOT produce more than one header row", async () => {
      const competitors: CompetitorEntity[] = [
        { domain: "bad\ndomain.com", label: null },
      ];
      const cols = buildRankingsColumns(competitors);
      const row: KeywordRankingRow = {
        keyword: "golf carts for sale",
        positions: { "bad\ndomain.com": 3 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lines = csv.split("\r\n").filter(Boolean);
      // header + exactly 1 data row = 2 lines
      expect(lines).toHaveLength(2);
    });

    it("a competitor domain containing \\r\\n is quoted in the header and does NOT split into extra logical rows", async () => {
      const competitors: CompetitorEntity[] = [
        { domain: "bad\r\ndomain.com", label: null },
      ];
      const cols = buildRankingsColumns(competitors);
      const row: KeywordRankingRow = {
        keyword: "golf carts for sale",
        positions: { "bad\r\ndomain.com": 2 },
        ourPosition: 4,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      expect(csv).toContain('"bad\r\ndomain.com"');
      // Use the RFC 4180-aware splitter — naive split("\r\n") would split
      // inside the quoted header cell and falsely report 3 lines.
      const logicalRows = splitLogicalRows(csv);
      // header + 1 data row = 2 logical rows
      expect(logicalRows).toHaveLength(2);
    });

    it("Our Position header is still the last column when the competitor domain contains \\n", async () => {
      const competitors: CompetitorEntity[] = [
        { domain: "bad\ndomain.com", label: null },
      ];
      const cols = buildRankingsColumns(competitors);
      const row: KeywordRankingRow = {
        keyword: "golf carts for sale",
        positions: { "bad\ndomain.com": 3 },
        ourPosition: 5,
      };
      exportToCsv("keyword-rankings-example.com", [row], cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const headerCells = parseCsvRow(csv.split("\r\n")[0]);
      // Keyword + "bad\ndomain.com" + Our Position = 3 header cells
      expect(headerCells).toHaveLength(3);
      expect(headerCells[0]).toBe("Keyword");
      expect(headerCells[1]).toBe("bad\ndomain.com");
      expect(headerCells[2]).toBe("Our Position");
    });

    it("total row count equals header + N regardless of domain/keyword newline content", async () => {
      // Both the keyword data and the competitor domain header contain newlines.
      const competitors: CompetitorEntity[] = [
        { domain: "bad\ndomain.com", label: null },
        { domain: "plain.com", label: "Plain Co" },
      ];
      const cols = buildRankingsColumns(competitors);
      const rows: KeywordRankingRow[] = [
        { keyword: "golf carts\nnear me", positions: { "bad\ndomain.com": 2, "plain.com": 5 }, ourPosition: 4 },
        { keyword: "electric\r\ncart", positions: { "bad\ndomain.com": 1, "plain.com": 3 }, ourPosition: 7 },
        { keyword: "plain keyword", positions: { "bad\ndomain.com": 4, "plain.com": 8 }, ourPosition: 6 },
      ];
      exportToCsv("keyword-rankings-example.com", rows, cols);
      const raw = await capturedBlob!.text();
      const csv = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      // Use the RFC 4180-aware splitter — quoted cells contain \n and \r\n.
      const logicalRows = splitLogicalRows(csv);
      // header + 3 data rows = 4 logical rows
      expect(logicalRows).toHaveLength(1 + rows.length);
    });
  });
});
