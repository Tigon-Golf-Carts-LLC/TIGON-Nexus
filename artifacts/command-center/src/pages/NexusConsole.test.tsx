import { useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import NexusConsole from "./NexusConsole";

const { stopped, startNew } = vi.hoisted(() => ({
  stopped: vi.fn(), startNew: vi.fn(),
}));
vi.mock("wouter", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/components/nexus/NexusOrb", () => ({
  default: () => <span>Standby</span>,
  useNexusLiveState: () => ({ state: "idle" }),
}));
vi.mock("@/lib/nexus", () => ({
  MISSING_CHAT_NOTICE: "This conversation expired or was deleted.",
  useMissingNexusConversation: () => ({ missing: false, recover: vi.fn(), startNew }),
}));
vi.mock("@/components/nexus/VoiceConsole", () => ({
  default: ({ onConversationMissing }: { onConversationMissing: (id: string) => void }) => {
    const [failed, setFailed] = useState(false);
    useEffect(() => () => stopped(), []);
    return <div>
      {failed && <><p>Old transcript</p><p role="alert">Old deletion error</p></>}
      <button onClick={() => { setFailed(true); onConversationMissing("voice-old"); }}>
        Simulate missing first voice turn
      </button>
    </div>;
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("resets child voice state even when a failed first turn never selected a parent conversation", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  render(<NexusConsole />);
  fireEvent.click(screen.getByText("Simulate missing first voice turn"));
  expect(screen.getByRole("status")).toHaveTextContent("expired or was deleted");
  expect(screen.getByText("Old transcript")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Start a new chat" }));
  expect(startNew).toHaveBeenCalledOnce();
  expect(stopped).toHaveBeenCalledOnce();
  expect(screen.queryByText("Old transcript")).toBeNull();
  expect(screen.queryByText("Old deletion error")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("Simulate missing first voice turn")).toBeVisible();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});
