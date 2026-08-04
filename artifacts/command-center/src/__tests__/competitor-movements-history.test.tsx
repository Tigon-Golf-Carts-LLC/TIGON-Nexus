/**
 * Guards the Competitor Movements card's "Not enough ranking history yet"
 * banner in ShareOfVoice.tsx.
 *
 * - When useGetCompetitorMovements reports hasHistory: false, the banner must
 *   render and the movements table / per-competitor badges must NOT.
 * - When hasHistory: true, the normal table (rows + headers + badges) renders
 *   and the banner does not.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ---------------------------------------------------------------------------
// Module mocks — hoisted before any imports
// ---------------------------------------------------------------------------

const mockToast = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast, toasts: [], dismiss: vi.fn() }),
  toast: mockToast,
}));

vi.mock("@/lib/exportCsv", () => ({
  exportToCsv: vi.fn(() => true),
  escapeCell: vi.fn((v: unknown) => String(v ?? "")),
}));

// Recharts' ResponsiveContainer needs real layout measurement; stub the lib.
vi.mock("recharts", () => {
  const Null = () => null;
  const Box = ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", null, children);
  return {
    ResponsiveContainer: Box,
    LineChart: Box,
    Line: Null,
    XAxis: Null,
    YAxis: Null,
    CartesianGrid: Null,
    Tooltip: Null,
    Legend: Null,
  };
});

vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
  useLocation: () => ["/", vi.fn()],
  useParams: () => ({ id: "1" }),
  useSearch: () => "",
}));

// ShareOfVoice imports ~50 named exports from the API client. Build the mock
// module programmatically: query hooks return { data: undefined }, mutation
// hooks return an inert mutation object, and *QueryKey getters return arrays.
const HOOK_NAMES = vi.hoisted(() => [
  "useGetWebsite",
  "useGetSerpConfig",
  "useListPriorityKeywords",
  "useListCompetitors",
  "useGetShareOfVoice",
  "useGetCompetitorMovements",
  "useGetSerpFeatures",
  "useGetKeywordRankings",
  "useGetSerpRecommendations",
  "useListSitemaps",
  "useGetMe",
  "useGetSerpStrategyNotes",
  "useGetPageFocusKeywords",
  "useGetCompetitorRankedKeywords",
  "useGetCompetitorStrategyNotes",
  "useListUsers",
]);

const MUTATION_NAMES = vi.hoisted(() => [
  "useUpdateSerpConfig",
  "useRunSerpTrackingForSite",
  "useAddPriorityKeyword",
  "useBulkAddPriorityKeywords",
  "useDeletePriorityKeyword",
  "useAddCompetitor",
  "useDeleteCompetitor",
  "useGenerateSerpRecommendations",
  "useCompleteRecommendationStep",
  "useUncompleteRecommendationStep",
  "useCrawlSitemap",
  "useAddSitemap",
  "useDeleteSitemap",
  "useCrawlSitemapEntry",
  "useDeclineSerpRecommendation",
  "useUpdateRecommendationUrl",
  "useSetPageFocusKeyword",
  "useDiscoverCompetitorKeywords",
  "useUpsertCompetitorStrategyNotes",
]);

const QUERY_KEY_NAMES = vi.hoisted(() => [
  "getGetWebsiteQueryKey",
  "getGetSerpConfigQueryKey",
  "getListPriorityKeywordsQueryKey",
  "getListCompetitorsQueryKey",
  "getGetShareOfVoiceQueryKey",
  "getGetCompetitorMovementsQueryKey",
  "getGetSerpFeaturesQueryKey",
  "getGetKeywordRankingsQueryKey",
  "getGetSerpRecommendationsQueryKey",
  "getListSitemapsQueryKey",
  "getGetSerpStrategyNotesQueryKey",
  "getGetPageFocusKeywordsQueryKey",
  "getGetCompetitorRankedKeywordsQueryKey",
  "getGetCompetitorStrategyNotesQueryKey",
]);

vi.mock("@workspace/api-client-react", () => {
  const mod: Record<string, unknown> = {};
  for (const name of HOOK_NAMES) mod[name] = vi.fn();
  for (const name of MUTATION_NAMES) mod[name] = vi.fn();
  for (const name of QUERY_KEY_NAMES) mod[name] = vi.fn(() => [name]);
  return mod;
});

// ---------------------------------------------------------------------------
// Static imports resolved after mocks are hoisted
// ---------------------------------------------------------------------------

import ShareOfVoice from "@/pages/ShareOfVoice";
import * as apiClient from "@workspace/api-client-react";
import { useGetCompetitorMovements, useGetMe } from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BANNER_TEXT = /not enough ranking history yet/i;

const movementsNoHistory = {
  hasHistory: false,
  fromDate: null,
  toDate: null,
  movements: [],
  byCompetitor: [],
};

const movementsWithHistory = {
  hasHistory: true,
  fromDate: "2026-07-27",
  toDate: "2026-08-03",
  movements: [
    {
      keyword: "best crm software",
      ourPreviousPosition: 3,
      ourCurrentPosition: 7,
      delta: 4,
      takenByDomain: "rival.com",
      takenByLabel: "Rival Inc",
    },
  ],
  byCompetitor: [{ domain: "rival.com", label: "Rival Inc", keywordsTaken: 1 }],
};

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function setDefaultHookReturns() {
  for (const name of HOOK_NAMES) {
    vi.mocked(
      (apiClient as unknown as Record<string, ReturnType<typeof vi.fn>>)[name],
    ).mockReturnValue({ data: undefined, isLoading: false });
  }
  for (const name of MUTATION_NAMES) {
    vi.mocked(
      (apiClient as unknown as Record<string, ReturnType<typeof vi.fn>>)[name],
    ).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
    });
  }
  vi.mocked(useGetMe).mockReturnValue({
    data: { role: "member" },
  } as ReturnType<typeof useGetMe>);
}

function setupMovements(data: unknown) {
  vi.mocked(useGetCompetitorMovements).mockReturnValue({
    data,
    isLoading: false,
  } as ReturnType<typeof useGetCompetitorMovements>);
}

function Wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  // The page registers IntersectionObservers for its section nav.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  setDefaultHookReturns();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Competitor Movements — 'not enough history' banner", () => {
  it("shows the banner and hides the table/badges when hasHistory is false", () => {
    setupMovements(movementsNoHistory);

    render(<Wrapper><ShareOfVoice /></Wrapper>);

    expect(screen.getByText(BANNER_TEXT)).toBeInTheDocument();
    // No movements table headers or empty-state row inside the card.
    expect(screen.queryByText("Our Prev")).not.toBeInTheDocument();
    expect(screen.queryByText("Our Now")).not.toBeInTheDocument();
    expect(screen.queryByText("Taken By")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no competitor takeovers this/i),
    ).not.toBeInTheDocument();
  });

  it("shows the banner even when the API also returns movement rows", () => {
    // Defensive: banner must win over any rows the API might send alongside
    // hasHistory: false — zero-count rows were the original bug.
    setupMovements({ ...movementsWithHistory, hasHistory: false });

    render(<Wrapper><ShareOfVoice /></Wrapper>);

    expect(screen.getByText(BANNER_TEXT)).toBeInTheDocument();
    expect(screen.queryByText("best crm software")).not.toBeInTheDocument();
    expect(screen.queryByText(/rival inc: 1 taken/i)).not.toBeInTheDocument();
  });

  it("renders the normal table and badges when hasHistory is true", () => {
    setupMovements(movementsWithHistory);

    render(<Wrapper><ShareOfVoice /></Wrapper>);

    expect(screen.queryByText(BANNER_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText("Our Prev")).toBeInTheDocument();
    expect(screen.getByText("Taken By")).toBeInTheDocument();
    expect(screen.getByText("best crm software")).toBeInTheDocument();
    expect(screen.getByText(/rival inc: 1 taken/i)).toBeInTheDocument();
  });
});
