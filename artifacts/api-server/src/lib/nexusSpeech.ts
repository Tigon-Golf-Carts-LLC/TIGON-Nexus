import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
let root = process.cwd();
while (!existsSync(resolve(root, "artifacts/api-server/python/setup_voice.py")) && dirname(root) !== root) root = dirname(root);
export const voiceDir = resolve(root, ".cache/nexus-voice");
export const localVoices: { id: string; name: string; modelId: string; speaker?: string }[] = [
  { id: "en_US-ljspeech-medium", name: "LJSpeech · English (US)", modelId: "en_US-ljspeech-medium" },
  { id: "en_US-lessac-medium", name: "Lessac · English (US)", modelId: "en_US-lessac-medium" },
  { id: "en_GB-vctk-medium-p232", name: "British male · Southern England (p232) · Free", modelId: "en_GB-vctk-medium", speaker: "p232" },
  { id: "en_GB-vctk-medium-p226", name: "British male · Surrey (p226) · Free", modelId: "en_GB-vctk-medium", speaker: "p226" },
  { id: "en_GB-vctk-medium-p273", name: "British male · Suffolk (p273) · Free", modelId: "en_GB-vctk-medium", speaker: "p273" },
  { id: "en_GB-vctk-medium-p274", name: "British male · Essex (p274) · Free", modelId: "en_GB-vctk-medium", speaker: "p274" },
  { id: "en_GB-northern_english_male-medium", name: "British male · Northern England · Free", modelId: "en_GB-northern_english_male-medium" },
];
type SetupState = "idle" | "verifying" | "downloading" | "ready" | "failed";
const models = [...new Set(localVoices.map(v => v.modelId)), "recognition"];
const modelStates = new Map<string, SetupState>(models.map(id => [id, "idle"]));
let setupRunning = false;
let setupError: string | null = null;
let updatedAt = new Date().toISOString();
export function localVoiceAvailable(id: string) {
  const voice = localVoices.find(v => v.id === id);
  return !!voice && modelStates.get(voice.modelId) === "ready" && existsSync(join(voiceDir, `${voice.modelId}.onnx`)) && existsSync(join(voiceDir, `${voice.modelId}.onnx.json`));
}
export function localSetupStatus() {
  const completed = models.filter(id => modelStates.get(id) === "ready").length;
  return {
    state: setupRunning ? "running" as const : setupError ? "failed" as const : completed === models.length ? "ready" as const : "idle" as const,
    completed, total: models.length, updatedAt, error: setupError,
    models: models.map(id => ({ id, state: modelStates.get(id)! })),
  };
}
export function speechAvailable() {
  return modelStates.get("recognition") === "ready" && existsSync(join(voiceDir, "model.tar.gz")) && localVoiceAvailable("en_US-ljspeech-medium");
}
export function initializeSpeech() {
  if (setupRunning) return false;
  setupRunning = true;
  setupError = null;
  updatedAt = new Date().toISOString();
  const child = spawn("python", ["-u", resolve(root, "artifacts/api-server/python/setup_voice.py")], { stdio: ["ignore", "pipe", "ignore"] });
  let finished = false;
  const finish = (ok: boolean) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    setupRunning = false;
    if (!ok || models.some(id => modelStates.get(id) !== "ready")) {
      setupError ||= "Local model setup failed. Check server network access, disk space and Python voice dependencies, then retry.";
      for (const id of models) if (modelStates.get(id) !== "ready") modelStates.set(id, "failed");
    }
    updatedAt = new Date().toISOString();
  };
  const timer = setTimeout(() => {
    setupError = "Local model setup timed out. An administrator can retry.";
    child.kill("SIGKILL");
    // Keep the single-flight guard until the process actually exits.
  }, 15 * 60_000);
  createInterface({ input: child.stdout }).on("line", line => {
    try {
      const event = JSON.parse(line);
      if (!models.includes(event.model) || !["verifying", "downloading", "ready", "failed"].includes(event.state)) return;
      // Already verified working models stay usable during a retry.
      if (modelStates.get(event.model) !== "ready" || event.state === "failed") modelStates.set(event.model, event.state);
      if (event.state === "failed") setupError = "A local model could not be downloaded or verified. An administrator can retry.";
      updatedAt = new Date().toISOString();
    } catch { /* Ignore non-protocol output; never return raw installer output. */ }
  });
  child.on("error", () => finish(false));
  child.on("close", code => finish(code === 0));
  return true;
}
let running = false;
export async function speakLocal(text: string, voiceId = "en_US-ljspeech-medium"): Promise<string> {
  if (!localVoiceAvailable(voiceId)) throw new Error("The selected local voice is not installed or is still downloading.");
  if (running) throw new Error("Local voice is busy. Try again shortly.");
  running = true;
  let dir: string | undefined;
  try {
    const voice = localVoices.find(v => v.id === voiceId)!;
    const args = ["--model", join(voiceDir, `${voice.modelId}.onnx`)];
    if (voice.speaker) {
      const config = JSON.parse(await readFile(join(voiceDir, `${voice.modelId}.onnx.json`), "utf8"));
      const speakerId = config.speaker_id_map?.[voice.speaker];
      if (!Number.isInteger(speakerId) || speakerId < 0) throw new Error("The selected speaker is missing from this voice model.");
      args.push("--speaker", String(speakerId));
    }
    dir = await mkdtemp(join(tmpdir(), "nexus-speech-"));
    const output = join(dir, "reply.wav");
    await new Promise<void>((resolveDone, reject) => {
      const child = spawn("piper", [...args, "--output_file", output], { stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, OMP_NUM_THREADS: "2" } });
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Local speech timed out.")); }, 45000);
      child.on("error", e => { clearTimeout(timer); reject(e); });
      child.stdin.on("error", () => {});
      child.on("close", code => { clearTimeout(timer); code === 0 ? resolveDone() : reject(new Error("Local speech failed.")); });
      child.stdin.end(text);
    });
    return (await readFile(output)).toString("base64");
  } finally { running = false; if (dir) await rm(dir, { recursive: true, force: true }); }
}
