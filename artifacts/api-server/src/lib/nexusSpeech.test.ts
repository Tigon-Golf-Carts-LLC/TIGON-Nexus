import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("node:fs", () => ({ existsSync: () => true }));
let child: EventEmitter & { stdout: PassThrough; kill: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
  spawn.mockReset().mockReturnValue(child);
});
afterEach(() => vi.useRealTimers());
function event(model: string, state: string) {
  child.stdout.write(JSON.stringify({ model, state, error: "https://secret.example/token" }) + "\n");
}

it("exposes multiple speakers only after their shared model is verified", async () => {
  const speech = await import("./nexusSpeech");
  speech.initializeSpeech();
  expect(speech.localVoiceAvailable("en_GB-vctk-medium-p232")).toBe(false);
  event("en_GB-vctk-medium", "ready");
  for (const speaker of ["p232", "p226", "p273", "p274"]) {
    expect(speech.localVoiceAvailable(`en_GB-vctk-medium-${speaker}`)).toBe(true);
  }
  expect(speech.localVoiceAvailable("en_GB-vctk-medium-p999")).toBe(false);
  expect(speech.localVoiceAvailable("../en_GB-vctk-medium")).toBe(false);
  child.emit("close", 0);
});

it("requires verification, reports progress, and prevents concurrent installers", async () => {
  const speech = await import("./nexusSpeech");
  expect(speech.localVoiceAvailable("en_US-ljspeech-medium")).toBe(false);
  expect(speech.initializeSpeech()).toBe(true);
  expect(speech.initializeSpeech()).toBe(false);
  expect(spawn).toHaveBeenCalledTimes(1);
  event("en_US-ljspeech-medium", "downloading");
  expect(speech.localSetupStatus().models[0].state).toBe("downloading");
  for (const id of [...new Set(speech.localVoices.map(v => v.modelId)), "recognition"]) event(id, "ready");
  child.emit("close", 0);
  expect(speech.localSetupStatus().state).toBe("ready");
  expect(speech.speechAvailable()).toBe(true);
});

it("sanitizes failures and preserves working voices during retry", async () => {
  const speech = await import("./nexusSpeech");
  speech.initializeSpeech();
  event("en_US-ljspeech-medium", "ready");
  event("en_US-lessac-medium", "failed");
  child.emit("close", 1);
  expect(speech.localSetupStatus().state).toBe("failed");
  expect(JSON.stringify(speech.localSetupStatus())).not.toContain("secret.example");
  expect(speech.localVoiceAvailable("en_US-ljspeech-medium")).toBe(true);
  expect(speech.initializeSpeech()).toBe(true);
  event("en_US-ljspeech-medium", "verifying");
  expect(speech.localVoiceAvailable("en_US-ljspeech-medium")).toBe(true);
  for (const id of [...new Set(speech.localVoices.map(v => v.modelId)), "recognition"]) event(id, "ready");
  child.emit("close", 0);
  expect(speech.localSetupStatus().error).toBeNull();
});

it("handles spawn errors and zero exits without verified models", async () => {
  const speech = await import("./nexusSpeech");
  speech.initializeSpeech();
  child.emit("error", new Error("secret path"));
  child.emit("close", -2);
  expect(speech.localSetupStatus().state).toBe("failed");
  expect(speech.localSetupStatus().error).not.toContain("secret path");
  speech.initializeSpeech();
  child.emit("close", 0);
  expect(speech.localSetupStatus().state).toBe("failed");
});

it("holds the retry lock until a timed-out process exits", async () => {
  const speech = await import("./nexusSpeech");
  speech.initializeSpeech();
  vi.advanceTimersByTime(15 * 60_000);
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  expect(speech.initializeSpeech()).toBe(false);
  child.emit("close", null);
  expect(speech.localSetupStatus().state).toBe("failed");
  expect(speech.localSetupStatus().error).toContain("timed out");
});
