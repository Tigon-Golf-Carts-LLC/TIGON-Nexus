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
});
