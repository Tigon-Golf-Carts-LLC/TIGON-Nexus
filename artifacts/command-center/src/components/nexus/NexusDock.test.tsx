import { useEffect } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import NexusDock from "./NexusDock";

const state = vi.hoisted(() => ({
  location: "/dashboard",
  navigate: vi.fn(),
  mounted: vi.fn(),
  stopped: vi.fn(),
}));
vi.mock("wouter", () => ({
  useLocation: () => [state.location, state.navigate],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
vi.mock("@/lib/nexus", () => ({
  useActiveConversation: () => [null, vi.fn()],
  useNexusConversation: () => ({ data: null }),
}));
vi.mock("./NexusOrb", () => ({ default: () => null }));
vi.mock("./NexusChat", () => ({
  default: () => {
    useEffect(() => {
      state.mounted();
      return () => state.stopped();
    }, []);
    return <div>Mounted conversation</div>;
  },
}));
afterEach(() => {
  cleanup();
  state.location = "/dashboard";
  vi.clearAllMocks();
});

it("navigates to the console without opening a drawer or starting hidden chat/voice", () => {
  render(<NexusDock />);
  const trigger = screen.getByRole("button", { name: "Open NEXUS assistant" });
  expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  expect(state.mounted).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  expect(state.navigate).toHaveBeenCalledExactlyOnceWith("/nexus/console");
  expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  expect(screen.queryByText("Mounted conversation")).toBeNull();
  expect(state.mounted).not.toHaveBeenCalled();
  // Navigation never starts the dock's chat, so there is nothing to stop.
  expect(state.stopped).not.toHaveBeenCalled();
});

it.each(["/nexus", "/nexus/console", "/nexus/settings"])(
  "hides the dock on %s and returns without a hidden conversation",
  (route) => {
    const view = render(<NexusDock />);
    fireEvent.click(screen.getByRole("button", { name: "Open NEXUS assistant" }));
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith("/nexus/console");
    state.location = route;
    view.rerender(<NexusDock />);
    expect(screen.queryByRole("button", { name: "Open NEXUS assistant" })).toBeNull();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.queryByText("Mounted conversation")).toBeNull();
    state.location = "/dashboard";
    view.rerender(<NexusDock />);
    expect(screen.getByRole("button", { name: "Open NEXUS assistant" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.queryByText("Mounted conversation")).toBeNull();
    view.unmount();
    expect(state.mounted).not.toHaveBeenCalled();
    expect(state.stopped).not.toHaveBeenCalled();
    expect(state.navigate).toHaveBeenCalledTimes(1);
  },
);
