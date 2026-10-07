import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";

// Explicit public command contract; do not import another artifact's server code.
const GEO_MODES = [
  "audit", "quick", "citability", "crawlers", "llmstxt", "brands", "platforms",
  "schema", "technical", "content", "report", "report-pdf", "compare", "proposal", "prospect",
];

const state = vi.hoisted(() => ({
  search: "websiteId=7", available: true, request: vi.fn(),
}));
vi.mock("wouter", () => ({
  useSearch: () => state.search,
  useLocation: () => ["/geo", vi.fn()],
  Link: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a>,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetMe: () => ({ data: { role: "analyst" } }),
  useListWebsites: () => ({ data: [{ id: 7, domain: "portfolio.example", displayName: "Portfolio" }], isSuccess: true }),
  useGetGeoConfig: () => ({ data: {
    scriptExecutionAvailable: true,
    modes: [...GEO_MODES, "skill"], providers: [{ id: "claude", available: true }],
    externalSearch: { available: state.available, modes: ["audit", "brands", "platforms"], maxQueries: 8, estimatedCostUsd: 0.08 },
  } }),
  useListGeoRuns: () => ({ data: [] }),
  // Keep real mutation state so pending assertions exercise React Query, not a manually set flag.
  useCreateGeoRun: () => useMutation({ mutationFn: state.request }),
  getListGeoRunsQueryKey: () => ["geo-runs"],
  getGetGeoConfigQueryKey: () => ["geo-config"],
  downloadGeoOutput: vi.fn(),
}));
import GeoTool from "@/pages/GeoTool";

let finish: (value: unknown) => void;
beforeEach(() => {
  state.search = "websiteId=7";
  state.available = true;
  state.request.mockReset().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  // Any accidental unmocked transport fails rather than contacting a provider.
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><GeoTool /></QueryClientProvider>);
  return userEvent.setup();
}
function command(mode: string, url: string) {
  return `Run /geo ${mode}${mode === "report-pdf" ? "" : ` ${url}`}`;
}
async function confirm(user: ReturnType<typeof userEvent.setup>) {
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getByRole("button", { name: "Run now" })).toBeDisabled();
  await user.click(dialog.getByRole("checkbox"));
  await user.dblClick(dialog.getByRole("button", { name: "Run now" }));
}

describe.each([
  { scope: "portfolio", search: "websiteId=7", url: "https://portfolio.example", target: { websiteId: 7 }, domain: "portfolio.example" },
  { scope: "external", search: `targetUrl=${encodeURIComponent("https://outside.example/path")}`, url: "https://outside.example/path", target: { targetUrl: "https://outside.example/path" }, domain: "https://outside.example/path" },
])("$scope command buttons", ({ search, url, target, domain }) => {
  it.each(GEO_MODES)("%s confirms the selected command, cancels safely, and submits once", async (mode) => {
    state.search = search;
    const user = mount();
    expect(screen.queryByRole("button", { name: /Run \/geo skill/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: command(mode, url) }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(command(mode, url).replace("Run ", ""));
    expect(dialog).toHaveTextContent(`on ${domain} using ${mode === "report-pdf" ? "direct Anthropic hosted execution" : "Claude"}`);
    expect(dialog).toHaveTextContent("No paid external searches.");
    if (mode === "audit") expect(dialog).toHaveTextContent("five parallel specialist reviews and one combined report");
    expect(state.request).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(state.request).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: command(mode, url) }));
    await confirm(user);
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
    expect(state.request.mock.calls[0][0]).toEqual({ data: {
      ...target, mode, provider: "claude", instructions: undefined, confirmCost: true, confirmExternalSearchCost: false,
    } });
    const buttons = screen.getAllByRole("button", { name: /^Run \/geo / });
    expect(buttons).toHaveLength(GEO_MODES.length);
    for (const button of buttons) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(screen.getByRole("button", { name: "Running…" })).toBeDisabled();
    expect(state.request).toHaveBeenCalledTimes(1);
    finish({});
    await waitFor(() => expect(screen.getByRole("button", { name: command(mode, url) })).toBeEnabled());
  }, 20_000);
});

describe("optional search consent", () => {
  it.each(["audit", "brands", "platforms"])("%s requires opt-in and cost acknowledgement", async (mode) => {
    const user = mount();
    await user.click(screen.getByRole("checkbox", { name: /Include live external searches/ }));
    await user.click(screen.getByRole("button", { name: command(mode, "https://portfolio.example") }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("up to 8 queries, estimated $0.08 additional DataForSEO charges");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(state.request).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: command(mode, "https://portfolio.example") }));
    await confirm(user);
    expect(state.request).toHaveBeenCalledTimes(1);
    expect(state.request.mock.calls[0][0].data).toMatchObject({ mode, confirmCost: true, confirmExternalSearchCost: true });
  });
  it("does not carry a search opt-in into unsupported commands", async () => {
    const user = mount();
    await user.click(screen.getByRole("checkbox", { name: /Include live external searches/ }));
    await user.click(screen.getByRole("button", { name: command("quick", "https://portfolio.example") }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("No paid external searches.");
    await confirm(user);
    expect(state.request.mock.calls[0][0].data.confirmExternalSearchCost).toBe(false);
  });
  it("disables unavailable search and never consents to its cost", async () => {
    state.available = false;
    const user = mount();
    expect(screen.getByRole("checkbox", { name: /Include live external searches/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: command("audit", "https://portfolio.example") }));
    await confirm(user);
    expect(state.request.mock.calls[0][0].data.confirmExternalSearchCost).toBe(false);
  });
});
