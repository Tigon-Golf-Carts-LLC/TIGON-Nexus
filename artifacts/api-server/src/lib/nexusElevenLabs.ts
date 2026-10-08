import { ReplitConnectors } from "@replit/connectors-sdk";
import { reserveSpeech, finishSpeech } from "./nexusSpeechUsage";

const connectors = new ReplitConnectors();
type Choice = { id: string; name: string; available: boolean };
let cache: { expires: number; voices: Choice[]; models: Choice[] } | undefined;
export async function elevenLabsCatalog() {
  if (cache && cache.expires > Date.now()) return cache;
  const [voicesRes, modelsRes] = await Promise.all([
    connectors.proxy("elevenlabs", "/v1/voices", { method: "GET" }),
    connectors.proxy("elevenlabs", "/v1/models", { method: "GET" }),
  ]);
  if (!voicesRes.ok || !modelsRes.ok) throw new Error(`ElevenLabs voice catalog unavailable (HTTP ${!voicesRes.ok ? voicesRes.status : modelsRes.status}). Check the ElevenLabs connection and its voice/model permissions.`);
  const voices = await voicesRes.json() as { voices: { voice_id: string; name: string }[] };
  const models = await modelsRes.json() as { model_id: string; name: string; can_do_text_to_speech: boolean }[];
  cache = {
    expires: Date.now() + 60000,
    voices: voices.voices.map(v => ({ id: v.voice_id, name: v.name, available: true })),
    models: models.filter(m => m.can_do_text_to_speech).map(m => ({ id: m.model_id, name: m.name, available: true })),
  };
  return cache;
}

export async function speakElevenLabs(text: string, voiceId: string, modelId: string) {
  const catalog = await elevenLabsCatalog();
  if (!catalog.voices.some(v => v.id === voiceId) || !catalog.models.some(m => m.id === modelId)) {
    throw new Error("Select an available ElevenLabs voice and text-to-speech model.");
  }
  const id = await reserveSpeech(modelId, Array.from(text).length);
  let usage: Record<string, number> | null = null;
  try {
  // No retry or fallback: another call could incur a second charge.
  const response = await connectors.proxy("elevenlabs", `/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: modelId }),
  });
  usage = reportedSpeechUsage(response.headers);
  if (!response.ok) throw new Error(`ElevenLabs speech failed (HTTP ${response.status}). Check account credits, permissions, and voice/model compatibility. No automatic retry was made.`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!data.length || !response.headers.get("content-type")?.startsWith("audio/")) throw new Error("ElevenLabs returned no valid audio. No retry was made.");
  await finishSpeech(id, "success", usage);
  return data.toString("base64");
  } catch (error) {
    await finishSpeech(id, "failed", usage);
    throw error;
  }
}

export function reportedSpeechUsage(headers: Headers): Record<string, number> | null {
  // Allowlist numeric usage only; never retain provider bodies or reply text.
  const usage: Record<string, number> = {};
  for (const key of ["character-cost", "x-character-count", "x-characters-used"]) {
    const raw = headers.get(key);
    if (raw !== null && raw.trim() !== "" && Number.isFinite(Number(raw)) && Number(raw) >= 0) usage[key] = Number(raw);
  }
  return Object.keys(usage).length ? usage : null;
}
