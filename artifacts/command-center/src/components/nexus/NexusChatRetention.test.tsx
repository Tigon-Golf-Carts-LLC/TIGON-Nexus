import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  NexusChatRetentionInput,
  NexusChatRetentionResult,
  NexusChatRetentionResultHealthStatus,
} from "@workspace/api-client-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NexusChatRetention from "./NexusChatRetention";

const auth = vi.hoisted(() => ({ userId: "owner-a" as string | null }));
vi.mock("@clerk/react", () => ({ useAuth: () => auth }));

const successAt = "2026-10-09T08:00:00.000Z";
const attemptAt = "2026-10-09T09:00:00.000Z";
function result(
  status: NexusChatRetentionResultHealthStatus,
  overrides: Partial<NexusChatRetentionResult> = {},
): NexusChatRetentionResult {
  return {
    days: status === "off" ? 0 : 30,
    health: {
      status,
      eligibleCount: status === "healthy" || status === "off" ? 0 : 17,
      lastSuccessAt: status === "pending" || status === "off" ? null : successAt,
      lastAttemptAt: status === "pending" || status === "off" ? null : attemptAt,
    },
    ...overrides,
  };
}
function response(body: NexusChatRetentionResult) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
function deferredResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

const clients: QueryClient[] = [];
const network = vi.fn<typeof fetch>();
function mount(client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})) {
  clients.push(client);
  const tree = () => <QueryClientProvider client={client}><NexusChatRetention /></QueryClientProvider>;
  const view = render(tree());
  return { ...view, client, refreshAuth: () => view.rerender(tree()) };
}

beforeEach(() => {
  auth.userId = "owner-a";
  network.mockReset();
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.clear());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("server-reported cleanup health", () => {
  const messages = {
    off: "Automatic cleanup is off.",
    pending: "Policy saved; waiting for a successful scheduled cleanup under this policy.",
    failed: "The last cleanup attempt failed. Deletion is not confirmed; scheduled cleanup will retry.",
    delayed: "Cleanup is delayed: no successful run for this policy in over 2 hours. Saving a policy does not complete deletion.",
    skipped: "The last cleanup attempt was skipped because another request was using your chats. Scheduled cleanup will retry.",
    backlog: "Cleanup succeeded, but eligible conversations remain. Further scheduled runs are needed.",
    healthy: "Cleanup is up to date. No conversations currently qualify for deletion.",
  } satisfies Record<NexusChatRetentionResultHealthStatus, string>;

  it.each(Object.entries(messages))("renders %s without implying a different outcome", async (status, message) => {
    const body = result(status as NexusChatRetentionResultHealthStatus);
    network.mockResolvedValueOnce(response(body));
    mount();
    const health = await screen.findByRole("status");
    expect(health).toHaveTextContent(message);
    expect(health).toHaveTextContent(`Your eligible backlog: ${body.health!.eligibleCount} conversations.`);
    expect(health).toHaveTextContent(body.health!.lastSuccessAt
      ? `Last successful cleanup: ${new Date(successAt).toLocaleString()}.`
      : "Last successful cleanup: No successful cleanup recorded.");
    if (body.health!.lastAttemptAt) {
      expect(health).toHaveTextContent(`Last attempt: ${new Date(attemptAt).toLocaleString()}.`);
    } else {
      expect(health).not.toHaveTextContent("Last attempt:");
    }
    for (const other of Object.values(messages).filter(value => value !== message)) {
      expect(health).not.toHaveTextContent(other);
    }
    expect(network).toHaveBeenCalledWith("/api/nexus/conversations/retention", expect.objectContaining({
      credentials: "include",
    }));
  });

  it("shows loading, then explicitly unavailable health when the response omits health", async () => {
    const request = deferredResponse();
    network.mockReturnValueOnce(request.promise);
    mount();
    expect(screen.getByText("Loading chat retention…")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    request.resolve(response({ days: 30 }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Cleanup health is unavailable. Saving a policy does not confirm deletion.",
    );
    expect(screen.queryByText(/Cleanup is up to date/)).not.toBeInTheDocument();
  });

  it.each(["http", "network"] as const)("hides cached health after a %s polling failure and recovers via Retry", async failure => {
    vi.useFakeTimers();
    network.mockResolvedValueOnce(response(result("healthy")));
    if (failure === "http") {
      network.mockResolvedValueOnce(new Response('{"error":"Unavailable"}', { status: 503 }));
    } else {
      network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    }
    network.mockResolvedValueOnce(response(result("backlog")));
    const { client } = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByRole("status")).toHaveTextContent(messages.healthy);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(network).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load chat retention.");
    // React Query retains the data on a refetch error; the UI must not present it as live health.
    expect(client.getQueryData(["nexus", "chat-retention", "owner-a"])).toEqual(result("healthy"));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(/Last successful cleanup:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Your eligible backlog:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByRole("status")).toHaveTextContent(messages.backlog);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hides unverified cached health during remount, failure, and recovery", async () => {
    const refresh = deferredResponse();
    const retry = deferredResponse();
    network.mockResolvedValueOnce(response(result("healthy")))
      .mockReturnValueOnce(refresh.promise)
      .mockReturnValueOnce(retry.promise);
    const first = mount();
    await screen.findByText(messages.healthy);
    first.unmount();
    mount(first.client);
    expect(screen.getByRole("status")).toHaveTextContent("Checking current cleanup health…");
    expect(screen.queryByText(messages.healthy)).not.toBeInTheDocument();
    expect(screen.queryByText(/Last successful cleanup:|Your eligible backlog:/)).not.toBeInTheDocument();
    refresh.resolve(new Response('{"error":"Unavailable"}', { status: 503 }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(messages.healthy)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.queryByText(messages.healthy)).not.toBeInTheDocument();
    retry.resolve(response(result("delayed")));
    await screen.findByText(messages.delayed);
    expect(screen.queryByText(messages.healthy)).not.toBeInTheDocument();
    expect(network).toHaveBeenCalledTimes(3);
  });
});

it("previews and confirms a policy without claiming eligible conversations were deleted", async () => {
  const preview: NexusChatRetentionResult = {
    days: 7, count: 23, before: "2026-10-02T08:00:00.000Z", token: "preview-token",
  };
  const saved = result("pending", { days: 7 });
  const bodies: NexusChatRetentionInput[] = [];
  let confirmed = false;
  network.mockImplementation(async (_url, init) => {
    if (init?.method !== "POST") return response(confirmed ? saved : result("off"));
    const body = JSON.parse(String(init.body)) as NexusChatRetentionInput;
    bodies.push(body);
    if (body.command === "preview") return response(preview);
    confirmed = true;
    return response(saved);
  });
  const view = mount();
  await screen.findByText("Automatic cleanup is off.");
  fireEvent.change(screen.getByLabelText("Automatically delete inactive conversations"), { target: { value: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview chat deletion" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("23 of your conversations currently qualify for permanent deletion");
  expect(dialog).toHaveTextContent("Counts can change before cleanup runs.");
  expect(screen.getByText(/Current setting:/)).toHaveTextContent("Off");
  expect(bodies).toEqual([{ command: "preview", days: 7 }]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm chat retention" }));
  await screen.findByText("Chat retention saved. No chats were deleted by saving; eligible chats will be removed during scheduled cleanup.");
  expect(bodies).toEqual([
    { command: "preview", days: 7 },
    { command: "confirm", token: "preview-token", confirmed: true },
  ]);
  expect(screen.getByText(/Current setting:/)).toHaveTextContent("7 days");
  expect(screen.getByText(/Policy saved; waiting/)).toBeInTheDocument();
  expect(screen.getByText(/Your eligible backlog:/)).toHaveTextContent("17 conversations");
  expect(screen.queryByText(/Cleanup is up to date/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  view.unmount();
  mount(view.client);
  await screen.findByText(/Policy saved; waiting/);
  expect(screen.queryByText(/Chat retention saved\./)).not.toBeInTheDocument();
  expect(screen.queryByText(/Cleanup is up to date/)).not.toBeInTheDocument();
});

it("isolates cached health and pending preview state across account switches", async () => {
  const previewRequest = deferredResponse();
  const ownerBRequest = deferredResponse();
  network.mockResolvedValueOnce(response(result("backlog")))
    .mockReturnValueOnce(previewRequest.promise)
    .mockReturnValueOnce(ownerBRequest.promise);
  const view = mount();
  await screen.findByText(/Your eligible backlog: 17/);
  fireEvent.change(screen.getByLabelText("Automatically delete inactive conversations"), { target: { value: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview chat deletion" }));
  await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
  auth.userId = "owner-b";
  view.refreshAuth();
  expect(screen.getByText("Loading chat retention…")).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.queryByText(/Your eligible backlog:/)).not.toBeInTheDocument();
  await act(async () => {
    previewRequest.resolve(response({ days: 7, count: 999, token: "owner-a-token", before: successAt }));
  });
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  ownerBRequest.resolve(response(result("off")));
  await screen.findByText("Automatic cleanup is off.");
  expect(screen.getByLabelText("Automatically delete inactive conversations")).toHaveValue("0");
  expect(screen.queryByText(/17 conversations|999|Cleanup succeeded/)).not.toBeInTheDocument();
  expect(view.client.getQueryData(["nexus", "chat-retention", "owner-a"])).toEqual(result("backlog"));
  expect(view.client.getQueryData(["nexus", "chat-retention", "owner-b"])).toEqual(result("off"));
  auth.userId = null;
  view.refreshAuth();
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
});
