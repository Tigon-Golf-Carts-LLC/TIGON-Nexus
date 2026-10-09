import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import NexusChat from "./NexusChat";
import { nexusKeys, useActiveConversation } from "@/lib/nexus";

vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "test-user" }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/nexus"] }));
vi.mock("./VoiceConsole", () => ({ default: () => null }));

const old = { id: "old", title: "Old chat", updatedAt: new Date().toISOString(), messages: [
  { role: "assistant", content: "Old response", createdAt: new Date().toISOString(),
    proposal: { id: "action", kind: "resolve_alert", description: "Old action", status: "pending", before: {}, after: {} } },
] };
let deleted = false;
let detailStatus = 200;
let sendStatus = 200;
let client: QueryClient;
let calls: { path: string; method: string; body?: string }[];

function setup(compact = false) {
  HTMLElement.prototype.scrollTo = vi.fn();
  deleted = false; detailStatus = 200; sendStatus = 200; calls = [];
  localStorage.setItem("nexus_active_conversation:test-user", "old");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(/^.*\/api\/nexus/, "");
    const method = init?.method ?? "GET";
    calls.push({ path, method, body: init?.body as string });
    let status = 200;
    let data: unknown;
    if (path === "/status") data = { available: true, localAvailable: true, claudeAvailable: true, canApprove: true };
    else if (path === "/conversations" && method === "POST") data = { ...old, id: "new", messages: [] };
    else if (path === "/conversations") data = deleted ? [] : [old];
    else if (path === "/conversations/old/messages" && sendStatus !== 200) {
      status = sendStatus; data = { error: "Website no longer exists" };
    } else if (path.startsWith("/conversations/old") && (deleted || detailStatus !== 200)) {
      status = deleted ? 404 : detailStatus; data = { error: status === 404 ? "Conversation not found" : "Temporary failure" };
    } else data = path.includes("/new") ? { ...old, id: "new", messages: [] } : old;
    return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(nexusKeys.list, [old]);
  function Harness() {
    const [id, select] = useActiveConversation();
    return <><span data-testid="selection">{id ?? "none"}</span><NexusChat conversationId={id} onConversationCreated={select} compact={compact} /></>;
  }
  render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
}
afterEach(() => { cleanup(); client?.clear(); localStorage.clear(); vi.unstubAllGlobals(); });

it.each([false, true])("clears a remotely deleted chat on refresh, keeping the draft (compact=%s)", async compact => {
  setup(compact);
  await screen.findByText("Old response");
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Unsent draft" } });
  deleted = true;
  await act(async () => { await client.invalidateQueries({ queryKey: nexusKeys.conv("old") }); });
  await screen.findByText(/This conversation expired or was deleted/);
  expect(screen.getByTestId("selection")).toHaveTextContent("none");
  expect(localStorage.getItem("nexus_active_conversation:test-user")).toBeNull();
  expect(screen.queryByText("Old response")).toBeNull();
  expect(screen.queryByText("Old action")).toBeNull();
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("Unsent draft");
  expect(client.getQueryData(nexusKeys.list)).toEqual([]);
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  fireEvent.click(screen.getByText("Start a new chat"));
  expect(calls.filter(c => c.method === "POST")).toHaveLength(0);
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("Unsent draft");
});

it("restores text after send gets 404 and does not replay anything when starting over", async () => {
  setup();
  await screen.findByText("Old response");
  deleted = true;
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "My message" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByText(/This conversation expired or was deleted/);
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("My message");
  expect(screen.queryByTestId("button-retry-send")).toBeNull();
  fireEvent.click(screen.getByText("Start a new chat"));
  expect(calls.filter(c => c.method === "POST")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(calls.some(c => c.path === "/conversations/new/messages")).toBe(true));
  expect(calls.filter(c => c.path.includes("/actions/"))).toHaveLength(0);
  expect(calls.filter(c => c.path === "/conversations/old/messages")).toHaveLength(1);
});

it("dismisses paid consent on deletion without charging or replaying it", async () => {
  setup();
  await screen.findByText("Old response");
  fireEvent.click(screen.getByTestId("button-provider-claude"));
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Paid draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  deleted = true;
  await act(async () => { await client.invalidateQueries({ queryKey: nexusKeys.conv("old") }); });
  await screen.findByText(/This conversation expired or was deleted/);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getByText("Start a new chat"));
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("Paid draft");
  expect(calls.filter(c => c.method === "POST")).toHaveLength(0);
});

it("keeps selection for non-404 send failures and offers the existing retry", async () => {
  setup();
  await screen.findByText("Old response");
  detailStatus = 500;
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Keep me" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByText("Message not delivered");
  expect(screen.getByTestId("selection")).toHaveTextContent("old");
  expect(screen.getByTestId("button-retry-send")).toBeInTheDocument();
  expect(screen.queryByText(/This conversation expired/)).toBeNull();
});

it("verifies a selection cleared in another tab before showing deletion recovery", async () => {
  setup();
  await screen.findByText("Old response");
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Other tab draft" } });
  deleted = true;
  localStorage.removeItem("nexus_active_conversation:test-user");
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: "nexus_active_conversation:test-user", oldValue: "old", newValue: null })));
  await screen.findByText(/This conversation expired or was deleted/);
  expect(screen.getByTestId("selection")).toHaveTextContent("none");
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("Other tab draft");
  expect(calls.filter(c => c.method === "POST")).toHaveLength(0);
});

it("keeps a live conversation when a send 404 refers to a missing resource", async () => {
  setup();
  await screen.findByText("Old response");
  sendStatus = 404;
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Prepare a change" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByText("Message not delivered");
  expect(screen.getByText("Website no longer exists")).toBeInTheDocument();
  expect(screen.getByTestId("selection")).toHaveTextContent("old");
  expect(screen.getByText("Old response")).toBeInTheDocument();
  expect(screen.queryByText(/This conversation expired/)).toBeNull();
  expect(client.getQueryData(nexusKeys.list)).toEqual([old]);
});

it("syncs New conversation from another tab after verifying the old chat still exists, keeping the draft", async () => {
  setup();
  await screen.findByText("Old response");
  fireEvent.change(screen.getByLabelText("Message NEXUS"), { target: { value: "Keep my draft" } });
  localStorage.removeItem("nexus_active_conversation:test-user");
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: "nexus_active_conversation:test-user", oldValue: "old", newValue: null })));
  await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("none"));
  expect(screen.getByLabelText("Message NEXUS")).toHaveValue("Keep my draft");
  expect(screen.queryByText(/This conversation expired/)).toBeNull();
  expect(client.getQueryData(nexusKeys.list)).toEqual([old]);
  expect(calls.filter(c => c.method === "POST")).toHaveLength(0);
});
