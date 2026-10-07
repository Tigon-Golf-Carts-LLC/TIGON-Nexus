import { useEffect } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import NexusDock from "./NexusDock";

const state = vi.hoisted(() => ({ location: "/dashboard", stopped: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => [state.location],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
vi.mock("@/lib/nexus", () => ({
  useActiveConversation: () => [null, vi.fn()],
  useNexusConversation: () => ({ data: null }),
}));
vi.mock("./NexusOrb", () => ({ default: () => null }));
vi.mock("./NexusChat", () => ({
  default: () => {
    useEffect(() => () => state.stopped(), []);
    return <div>Mounted conversation</div>;
  },
}));
afterEach(() => {
  cleanup();
  state.location = "/dashboard";
  vi.clearAllMocks();
});

it("starts collapsed and unmounts chat on close, restoring trigger focus", async () => {
  render(<NexusDock />);
  const trigger = screen.getByRole("button", { name: "Open NEXUS assistant" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog")).toHaveAttribute("data-nexus-dock");
  expect(screen.getByText("Mounted conversation")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByText("Mounted conversation")).toBeNull();
  expect(state.stopped).toHaveBeenCalledOnce();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("cleans up an open conversation on navigation and stays collapsed on return", () => {
  const view = render(<NexusDock />);
  fireEvent.click(screen.getByRole("button", { name: "Open NEXUS assistant" }));
  state.location = "/nexus";
  view.rerender(<NexusDock />);
  expect(state.stopped).toHaveBeenCalledOnce();
  state.location = "/dashboard";
  view.rerender(<NexusDock />);
  expect(screen.queryByRole("dialog")).toBeNull();
});
