import { beforeEach, describe, expect, it, vi } from "vitest";
const { proxy } = vi.hoisted(() => ({ proxy: vi.fn() }));
const { reserve, finish } = vi.hoisted(() => ({ reserve: vi.fn(), finish: vi.fn() }));
vi.mock("./nexusSpeechUsage", () => ({ reserveSpeech: reserve, finishSpeech: finish }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class { proxy = proxy; },
}));
function catalog() {
  proxy.mockResolvedValueOnce(new Response(JSON.stringify({ voices: [{ voice_id: "voice1", name: "Voice One" }] })));
  proxy.mockResolvedValueOnce(new Response(JSON.stringify([
    { model_id: "tts1", name: "Speech", can_do_text_to_speech: true },
    { model_id: "stt1", name: "Transcription", can_do_text_to_speech: false },
  ])));
}
beforeEach(() => { vi.resetModules(); proxy.mockReset(); reserve.mockReset().mockResolvedValue("id"); finish.mockReset().mockResolvedValue(undefined); });
describe("ElevenLabs speech connector", () => {
  it("loads only real TTS-capable models, caches metadata, never generates speech", async () => {
    catalog();
    const { elevenLabsCatalog } = await import("./nexusElevenLabs");
    const result = await elevenLabsCatalog();
    expect(result.models.map(m => m.id)).toEqual(["tts1"]);
    expect(result.voices[0].id).toBe("voice1");
    await elevenLabsCatalog();
    expect(proxy).toHaveBeenCalledTimes(2);
    expect(proxy.mock.calls.every(c => c[2].method === "GET")).toBe(true);
  });
  it("rejects an unlisted voice before any paid request", async () => {
    catalog();
    const { speakElevenLabs } = await import("./nexusElevenLabs");
    await expect(speakElevenLabs("Hello", "../wrong", "tts1")).rejects.toThrow("Select an available");
    expect(proxy).toHaveBeenCalledTimes(2);
  });
  it("uses exactly the selected voice/model and returns MP3 bytes", async () => {
    catalog();
    proxy.mockResolvedValueOnce(new Response(new Uint8Array([73, 68, 51, 1]), { headers: { "content-type": "audio/mpeg" } }));
    const { speakElevenLabs } = await import("./nexusElevenLabs");
    const audio = await speakElevenLabs("Hello", "voice1", "tts1");
    expect(Buffer.from(audio, "base64")).toEqual(Buffer.from([73, 68, 51, 1]));
    expect(proxy.mock.calls[2][1]).toContain("/v1/text-to-speech/voice1");
    expect(JSON.parse(proxy.mock.calls[2][2].body)).toEqual({ text: "Hello", model_id: "tts1" });
  });
  it("surfaces provider failures without retrying or falling back", async () => {
    catalog();
    proxy.mockResolvedValueOnce(new Response("insufficient credits", { status: 402 }));
    const { speakElevenLabs } = await import("./nexusElevenLabs");
    await expect(speakElevenLabs("Hello", "voice1", "tts1")).rejects.toThrow("HTTP 402");
    expect(proxy).toHaveBeenCalledTimes(3);
    expect(finish).toHaveBeenCalledWith("id", "failed", null);
  });
  it("never makes a paid request when reservation fails", async () => {
    catalog();
    reserve.mockRejectedValue(new Error("quota"));
    const { speakElevenLabs } = await import("./nexusElevenLabs");
    await expect(speakElevenLabs("Hello", "voice1", "tts1")).rejects.toThrow("quota");
    expect(proxy).toHaveBeenCalledTimes(2);
  });
  it("counts Unicode characters and records only numeric reported usage", async () => {
    catalog();
    proxy.mockResolvedValueOnce(new Response("audio", { headers: { "content-type": "audio/mpeg", "character-cost": "2", "reply-text": "private" } }));
    const { speakElevenLabs, reportedSpeechUsage } = await import("./nexusElevenLabs");
    await speakElevenLabs("A😀", "voice1", "tts1");
    expect(reserve).toHaveBeenCalledWith("tts1", 2);
    expect(finish).toHaveBeenCalledWith("id", "success", { "character-cost": 2 });
    expect(reportedSpeechUsage(new Headers({ "character-cost": "invalid" }))).toBeNull();
  });
});
