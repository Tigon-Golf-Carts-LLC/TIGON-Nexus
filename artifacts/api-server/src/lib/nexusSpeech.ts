import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { tmpdir } from "node:os";
let root = process.cwd();
while (!existsSync(resolve(root, "artifacts/api-server/python/setup_voice.py")) && dirname(root) !== root) root = dirname(root);
export const voiceDir = resolve(root, ".cache/nexus-voice");
export function speechAvailable() {
  return existsSync(join(voiceDir, "model.tar.gz")) && existsSync(join(voiceDir, "en_US-ljspeech-medium.onnx.json")) && existsSync(join(voiceDir, "en_US-ljspeech-medium.onnx"));
}
export function initializeSpeech() {
  const child = spawn("python", [resolve(root, "artifacts/api-server/python/setup_voice.py")], { stdio: "ignore" });
  child.on("error", () => {});
}
let running = false;
export async function speakLocal(text: string): Promise<string> {
  if (!speechAvailable()) throw new Error("Local speech models are not ready.");
  if (running) throw new Error("Local voice is busy. Try again shortly.");
  running = true;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "nexus-speech-"));
    const output = join(dir, "reply.wav");
    await new Promise<void>((resolveDone, reject) => {
      const child = spawn("piper", ["--model", join(voiceDir, "en_US-ljspeech-medium.onnx"), "--output_file", output], { stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, OMP_NUM_THREADS: "2" } });
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Local speech timed out.")); }, 45000);
      child.on("error", e => { clearTimeout(timer); reject(e); });
      child.stdin.on("error", () => {});
      child.on("close", code => { clearTimeout(timer); code === 0 ? resolveDone() : reject(new Error("Local speech failed.")); });
      child.stdin.end(text);
    });
    return (await readFile(output)).toString("base64");
  } finally { running = false; if (dir) await rm(dir, { recursive: true, force: true }); }
}
