import { spawn } from "node:child_process";
export const LOCAL_MODEL = "qwen2.5:1.5b";
export const LOCAL_URL = "http://127.0.0.1:11434";
let starting: Promise<void> | undefined;
export async function localAvailable() {
  try {
    const response = await fetch(`${LOCAL_URL}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const data = await response.json() as { models?: { name: string }[] };
    return data.models?.some((m: { name: string }) => m.name === LOCAL_MODEL) === true;
  } catch { return false; }
}
export function startLocalModel() {
  if (starting) return starting;
  starting = (async () => {
    try {
      await fetch(`${LOCAL_URL}/api/tags`, { signal: AbortSignal.timeout(1000) });
    } catch {
      const child = spawn("ollama", ["serve"], {
        env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434", OLLAMA_NUM_PARALLEL: "1", OLLAMA_MAX_LOADED_MODELS: "1" },
        stdio: "ignore",
      });
      child.on("error", () => {}); // Availability is checked explicitly; never fall back to a paid model.
      process.once("exit", () => child.kill());
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 500));
        try { await fetch(`${LOCAL_URL}/api/tags`, { signal: AbortSignal.timeout(1000) }); break; } catch {}
      }
    }
    if (!await localAvailable()) {
      const response = await fetch(`${LOCAL_URL}/api/pull`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: LOCAL_MODEL, stream: false }), signal: AbortSignal.timeout(600000),
      });
      if (!response.ok) throw new Error("Local model download failed");
    }
  })().catch(() => { starting = undefined; });
  return starting;
}
