import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeviceSpeech, deviceVoices, deviceSpeechProblem } from "./deviceSpeech";
import { DEFAULT_VOICE_PREFS } from "./voicePrefs";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
function setup() {
  const speech = { getVoices: () => [
    { voiceURI: "installed", localService: true, lang: "en-US" },
    { voiceURI: "remote", localService: false, lang: "en-US" },
  ], speak: vi.fn(), cancel: vi.fn(), resume: vi.fn(), pause: vi.fn() };
  vi.stubGlobal("window", { speechSynthesis: speech });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  return speech;
}
describe("on-device speech privacy and playback", () => {
  it("excludes remote voices and never silently replaces a selection", () => {
    setup();
    expect(deviceVoices().map(v => v.voiceURI)).toEqual(["installed"]);
    expect(deviceSpeechProblem({ ...DEFAULT_VOICE_PREFS, browserVoiceURI: "remote" })).toContain("Select");
    expect(() => createDeviceSpeech("hello", { ...DEFAULT_VOICE_PREFS, browserVoiceURI: "remote" }, { onEnd() {}, onError() {} })).toThrow();
  });
  it("applies voice, speed, volume and rejects stale callbacks after stop", () => {
    vi.useFakeTimers();
    const speech = setup();
    const end = vi.fn(), error = vi.fn(), start = vi.fn();
    const controller = createDeviceSpeech("Hello", { ...DEFAULT_VOICE_PREFS, browserVoiceURI: "installed", speed: 1.4, volume: 0.6 }, { onEnd: end, onError: error, onStart: start });
    controller.start();
    const utterance = speech.speak.mock.calls[0][0];
    expect(utterance.rate).toBe(1.4); expect(utterance.volume).toBe(0.6);
    expect(utterance.voice.voiceURI).toBe("installed");
    utterance.onstart(); expect(start).toHaveBeenCalledOnce();
    controller.pause(); controller.resume();
    expect(speech.pause).toHaveBeenCalledOnce();
    controller.stop(); utterance.onend(); utterance.onerror({ error: "canceled" });
    vi.runAllTimers();
    expect(end).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
  });
  it("surfaces a voice that never starts, rather than silently hanging", () => {
    vi.useFakeTimers(); setup(); const error = vi.fn();
    createDeviceSpeech("Hello", { ...DEFAULT_VOICE_PREFS, browserVoiceURI: "installed" }, { onEnd() {}, onError: error }).start();
    vi.advanceTimersByTime(10000);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("did not start"));
  });
});
