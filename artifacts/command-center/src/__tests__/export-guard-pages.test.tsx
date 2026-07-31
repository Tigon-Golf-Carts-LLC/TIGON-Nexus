/**
 * Component-level export-guard tests for TechnicalIssues, PaidChannels, and AiSearch.
 *
 * For each page, two guard scenarios are covered:
 *
 * A) Button disabled when data is empty — button is disabled and
 *    URL.createObjectURL is never called.
 *
 * B) Toast fires when exportToCsv returns false — the page is rendered with
 *    non-empty data (button enabled), exportToCsv is mocked to return false
 *    (simulating the empty-rows guard), the button is clicked, and:
 *      - toast() is called with title "Nothing to export"
 *      - URL.createObjectURL is NOT called
 *
 * C) Toast does NOT fire when exportToCsv succeeds — same setup but
 *    exportToCsv returns true, so toast() is never called.
 *
 * useToast is mocked per-test so the captured `toast` spy is fresh and the
 * persistent module-level toast state from use-toast.ts cannot bleed across tests.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ---------------------------------------------------------------------------
// Module mocks — hoisted before any imports
// ---------------------------------------------------------------------------

// vi.hoisted ensures mockToast is created in the hoisted scope so it can be
// referenced inside the vi.mock() factory (which is itself hoisted to top-of-file).
const mockToast = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast, toasts: [], dismiss: vi.fn() }),
  toast: mockToast,
}));

vi.mock("@/lib/exportCsv", () => ({
  exportToCsv: vi.fn(),
  escapeCell: vi.fn((v: unknown) => String(v ?? "")),
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetMe: vi.fn(),
  useListTechnicalIssues: vi.fn(),
  useRunTechnicalCrawl: vi.fn(),
  getListTechnicalIssuesQueryKey: vi.fn(() => ["technical-issues"]),
  useGetPaidPerformance: vi.fn(),
  useRunPaidIngestion: vi.fn(),
  getGetPaidPerformanceQueryKey: vi.fn(() => ["paid-performance"]),
  useGetAiVisibilityPortfolio: vi.fn(),
  useRunAiVisibilityChecks: vi.fn(),
  getGetAiVisibilityPortfolioQueryKey: vi.fn(() => ["ai-visibility-portfolio"]),
}));

vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
  useLocation: () => ["/", vi.fn()],
  useParams: () => ({}),
}));

// ---------------------------------------------------------------------------
// Static imports of pages and mocked modules (resolved after mocks are hoisted)
// ---------------------------------------------------------------------------

import TechnicalIssues from "@/pages/TechnicalIssues";
import PaidChannels from "@/pages/PaidChannels";
import AiSearch from "@/pages/AiSearch";
import { exportToCsv } from "@/lib/exportCsv";
import {
  useGetMe,
  useListTechnicalIssues,
  useRunTechnicalCrawl,
  useGetPaidPerformance,
  useRunPaidIngestion,
  useGetAiVisibilityPortfolio,
  useRunAiVisibilityChecks,
} from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Minimal sample rows — enough to enable the Export CSV button
// ---------------------------------------------------------------------------

const oneTechnicalIssue = [
  {
    websiteId: "1",
    domain: "example.com",
    severity: "high",
    issueType: "missing_title",
    pageUrl: "https://example.com",
    detail: "Title missing",
    crawlDate: "2026-07-01T00:00:00Z",
  },
];

const oneCampaign = [
  {
    campaignId: "c1",
    name: "Brand",
    platform: "google_ads",
    accountName: "Tigon",
    accountId: "a1",
    domain: "example.com",
    websiteId: null,
    status: "enabled",
    cost: 100,
    clicks: 10,
    conversions: 2,
    roas: 2.0,
  },
];

const oneSite = [
  {
    websiteId: "1",
    domain: "example.com",
    aiVisibilityScore: 70,
    totalRequests7d: 500,
    activeBots: 3,
    citationRatePct: 12,
    invisible: false,
    clicks7d: 100,
  },
];

// ---------------------------------------------------------------------------
// Mock setup helpers
// ---------------------------------------------------------------------------

function mockCommonHooks() {
  vi.mocked(useGetMe).mockReturnValue({ data: { role: "member" } } as ReturnType<typeof useGetMe>);
  vi.mocked(useRunTechnicalCrawl).mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useRunTechnicalCrawl>);
  vi.mocked(useRunPaidIngestion).mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useRunPaidIngestion>);
  vi.mocked(useRunAiVisibilityChecks).mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useRunAiVisibilityChecks>);
}

function setupTechnicalIssues(data: unknown[]) {
  vi.mocked(useListTechnicalIssues).mockReturnValue({ data, isLoading: false } as ReturnType<typeof useListTechnicalIssues>);
}

function setupPaidChannels(campaigns: unknown[]) {
  vi.mocked(useGetPaidPerformance).mockReturnValue({
    data: {
      topCampaigns: campaigns,
      byAccount: [],
      trend: [],
      totals: { cost: 0, conversions: 0, roas: 0, calls: 0 },
    },
    isLoading: false,
  } as unknown as ReturnType<typeof useGetPaidPerformance>);
}

function setupAiSearch(sites: unknown[]) {
  vi.mocked(useGetAiVisibilityPortfolio).mockReturnValue({
    data: {
      sites,
      byBot: [],
      avgScore: 0,
      trackedSites: sites.length,
      invisibleCount: 0,
      totalRequests7d: 0,
    },
    isLoading: false,
  } as unknown as ReturnType<typeof useGetAiVisibilityPortfolio>);
}

// ---------------------------------------------------------------------------
// Render wrapper — React Query only (Toaster not needed since useToast is mocked)
// ---------------------------------------------------------------------------

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function Wrapper({ children }: { children: React.ReactNode }) {
  const qc = makeQueryClient();
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

// ---------------------------------------------------------------------------
// Per-test setup / teardown
// ---------------------------------------------------------------------------

let createObjectURLSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mockCommonHooks();
  mockToast.mockClear();
  createObjectURLSpy = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:mock-url");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ============================================================================
// TechnicalIssues
// ============================================================================

describe("TechnicalIssues — Export CSV guard", () => {
  describe("button is disabled when issue list is empty", () => {
    it("Export CSV button is disabled", () => {
      setupTechnicalIssues([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><TechnicalIssues /></Wrapper>);

      expect(screen.getByRole("button", { name: /export csv/i })).toBeDisabled();
    });

    it("no download is triggered when the disabled button is clicked", () => {
      setupTechnicalIssues([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><TechnicalIssues /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });
  });

  describe("'Nothing to export' toast fires when guard triggers", () => {
    it("toast() is called with title 'Nothing to export' when exportToCsv returns false", () => {
      setupTechnicalIssues(oneTechnicalIssue);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><TechnicalIssues /></Wrapper>);

      const exportButton = screen.getByRole("button", { name: /export csv/i });
      expect(exportButton).not.toBeDisabled();
      fireEvent.click(exportButton);

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });

    it("URL.createObjectURL is NOT called when guard triggers toast", () => {
      setupTechnicalIssues(oneTechnicalIssue);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><TechnicalIssues /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });

    it("toast() is NOT called when exportToCsv succeeds (returns true)", () => {
      setupTechnicalIssues(oneTechnicalIssue);
      vi.mocked(exportToCsv).mockReturnValue(true);

      render(<Wrapper><TechnicalIssues /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(mockToast).not.toHaveBeenCalled();
    });
  });
});

// ============================================================================
// PaidChannels
// ============================================================================

describe("PaidChannels — Export CSV guard", () => {
  describe("button is disabled when campaigns list is empty", () => {
    it("Export CSV button is disabled", () => {
      setupPaidChannels([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><PaidChannels /></Wrapper>);

      expect(screen.getByRole("button", { name: /export csv/i })).toBeDisabled();
    });

    it("no download is triggered when the disabled button is clicked", () => {
      setupPaidChannels([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><PaidChannels /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });
  });

  describe("'Nothing to export' toast fires when guard triggers", () => {
    it("toast() is called with title 'Nothing to export' when exportToCsv returns false", () => {
      setupPaidChannels(oneCampaign);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><PaidChannels /></Wrapper>);

      const exportButton = screen.getByRole("button", { name: /export csv/i });
      expect(exportButton).not.toBeDisabled();
      fireEvent.click(exportButton);

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });

    it("URL.createObjectURL is NOT called when guard triggers toast", () => {
      setupPaidChannels(oneCampaign);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><PaidChannels /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });

    it("toast() is NOT called when exportToCsv succeeds (returns true)", () => {
      setupPaidChannels(oneCampaign);
      vi.mocked(exportToCsv).mockReturnValue(true);

      render(<Wrapper><PaidChannels /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(mockToast).not.toHaveBeenCalled();
    });
  });
});

// ============================================================================
// AiSearch
// ============================================================================

describe("AiSearch — Export CSV guard", () => {
  describe("button is disabled when sites list is empty", () => {
    it("Export CSV button is disabled", () => {
      setupAiSearch([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><AiSearch /></Wrapper>);

      expect(screen.getByRole("button", { name: /export csv/i })).toBeDisabled();
    });

    it("no download is triggered when the disabled button is clicked", () => {
      setupAiSearch([]);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><AiSearch /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });
  });

  describe("'Nothing to export' toast fires when guard triggers", () => {
    it("toast() is called with title 'Nothing to export' when exportToCsv returns false", () => {
      setupAiSearch(oneSite);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><AiSearch /></Wrapper>);

      const exportButton = screen.getByRole("button", { name: /export csv/i });
      expect(exportButton).not.toBeDisabled();
      fireEvent.click(exportButton);

      expect(mockToast).toHaveBeenCalledOnce();
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Nothing to export" }),
      );
    });

    it("URL.createObjectURL is NOT called when guard triggers toast", () => {
      setupAiSearch(oneSite);
      vi.mocked(exportToCsv).mockReturnValue(false);

      render(<Wrapper><AiSearch /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(createObjectURLSpy).not.toHaveBeenCalled();
    });

    it("toast() is NOT called when exportToCsv succeeds (returns true)", () => {
      setupAiSearch(oneSite);
      vi.mocked(exportToCsv).mockReturnValue(true);

      render(<Wrapper><AiSearch /></Wrapper>);
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

      expect(mockToast).not.toHaveBeenCalled();
    });
  });
});
