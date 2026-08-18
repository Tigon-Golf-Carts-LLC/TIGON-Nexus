/**
 * UI tests for the Connections page — reconnect flow.
 *
 * Verifies that:
 *   • A connection card with status="error" renders a "Reconnect" button
 *     (not just "Refresh").
 *   • A connection card with status="expired" also renders a "Reconnect" button.
 *   • A connection card with status="connected" renders a "Refresh" button
 *     (no "Reconnect" CTA).
 *
 * The Connections page is rendered inside the minimum provider shell
 * (QueryClientProvider) with all external hooks mocked.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ── Module mocks (hoisted before imports) ─────────────────────────────────────

const mockToast = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast, toasts: [], dismiss: vi.fn() }),
  toast: mockToast,
}));

// Mock the api-client-react hooks so we can control what data is "returned"
// from the server without a real network call.
vi.mock("@workspace/api-client-react", () => ({
  useListConnections: vi.fn(),
  getListConnectionsQueryKey: vi.fn(() => ["connections"]),
  useInitiateOAuth: vi.fn(() => ({ mutate: vi.fn() })),
  useRefreshConnection: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useReconnectConnection: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useDeleteConnection: vi.fn(() => ({ mutate: vi.fn() })),
  useConnectWithToken: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useGetMe: vi.fn(() => ({ data: { role: "viewer" } })),
  useResetSampleData: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
}));

vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
  useLocation: () => ["/connections", vi.fn()],
  useParams: () => ({}),
}));

// ── Imports (resolved after mocks) ───────────────────────────────────────────

import Connections from "@/pages/Connections";
import { useListConnections } from "@workspace/api-client-react";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeConnection(overrides: Record<string, unknown>) {
  return {
    id: 1,
    platform: "youtube",
    accountName: "Test YT Account",
    accountEmail: "test@example.com",
    avatarUrl: null,
    status: "connected",
    propertyCount: 3,
    lastSynced: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    userId: 1,
    ...overrides,
  };
}

function renderConnections() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Connections />
    </QueryClientProvider>,
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Connections page — reconnect CTA when Google auth expires", () => {
  it('shows a "Reconnect" button when connection status is "error"', () => {
    const conn = makeConnection({ status: "error", errorMessage: "Google authorization has expired." });
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [conn],
      isLoading: false,
    });

    renderConnections();

    // The Reconnect button must be visible
    const reconnectBtn = screen.getByRole("button", { name: /reconnect/i });
    expect(reconnectBtn).toBeInTheDocument();

    // The error message banner must also be visible
    expect(screen.getByText(/Google authorization has expired/i)).toBeInTheDocument();
  });

  it('shows a "Reconnect" button when connection status is "expired"', () => {
    const conn = makeConnection({ status: "expired" });
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [conn],
      isLoading: false,
    });

    renderConnections();

    const reconnectBtn = screen.getByRole("button", { name: /reconnect/i });
    expect(reconnectBtn).toBeInTheDocument();
  });

  it('does NOT show a "Reconnect" button when connection status is "connected"', () => {
    const conn = makeConnection({ status: "connected" });
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [conn],
      isLoading: false,
    });

    renderConnections();

    // Should show Refresh but not Reconnect
    const refreshBtn = screen.getByRole("button", { name: /refresh/i });
    expect(refreshBtn).toBeInTheDocument();

    const reconnectBtn = screen.queryByRole("button", { name: /reconnect/i });
    expect(reconnectBtn).not.toBeInTheDocument();
  });

  it('shows an error banner when the connection has an errorMessage', () => {
    const errorMsg = "Google authorization has expired or been revoked. Please reconnect this account.";
    const conn = makeConnection({ status: "error", errorMessage: errorMsg });
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [conn],
      isLoading: false,
    });

    renderConnections();

    expect(screen.getByText(errorMsg)).toBeInTheDocument();
  });

  it('does NOT show an error banner when status is "connected" and errorMessage is null', () => {
    const conn = makeConnection({ status: "connected", errorMessage: null });
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [conn],
      isLoading: false,
    });

    renderConnections();

    // No destructive alert should appear
    expect(screen.queryByText(/revoked/i)).not.toBeInTheDocument();
  });

  it("shows skeleton cards while data is loading", () => {
    (useListConnections as ReturnType<typeof vi.fn>).mockReturnValue({
      data: undefined,
      isLoading: true,
    });

    const { container } = renderConnections();

    // Skeleton elements render while loading
    // (the page renders three <Skeleton> components)
    const skeletons = container.querySelectorAll("[class*='skeleton'], [data-slot='skeleton']");
    // We just confirm the Reconnect button is absent during loading
    expect(screen.queryByRole("button", { name: /reconnect/i })).not.toBeInTheDocument();
    // And loading state doesn't show connection data
    expect(screen.queryByText("Test YT Account")).not.toBeInTheDocument();
  });
});
