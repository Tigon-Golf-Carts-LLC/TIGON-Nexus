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
