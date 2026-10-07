import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { promisify } from "node:util";
import OpenAI from "openai";

export const NEXUS_MODEL = "gpt-5.4-mini";
function runnerPath() {
  let root = process.cwd();
  for (let i = 0; i < 6; i++, root = dirname(root)) {
    const candidate = resolve(root, "artifacts/api-server/python/nexus_runner.py");
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("The OpenJarvis runtime is missing");
}
// The Python process never receives provider/database credentials.
function pythonEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ["PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONUSERBASE", "LANG", "LD_LIBRARY_PATH"].includes(key)));
}
export async function checkNexusRuntime() {
  await promisify(execFile)("python", [runnerPath(), "--check"], { timeout: 15000, env: pythonEnv() });
}
export interface VoiceInput { audio: string; format: "wav" }
export async function runNexusAgent(prompt: string, voice?: VoiceInput) {
  const client = new OpenAI({
    apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
    baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    timeout: 90000, maxRetries: 0,
  });
  return new Promise<{ content: string; audio?: { data: string; format: "wav" } }>((resolveResult, reject) => {
    const child = spawn("python", [runnerPath()], { env: pythonEnv(), stdio: ["pipe", "pipe", "pipe"] });
    const abort = new AbortController();
    let settled = false, generated = false;
    let outputAudio: { data: string; format: "wav" } | undefined;
    let stderr = "";
    const finish = (error?: Error, content?: string) => {
      if (settled) return;
      settled = true; clearTimeout(timer); abort.abort(); child.kill();
      if (error) reject(error);
      else resolveResult({ content: content!, audio: outputAudio });
    };
    const timer = setTimeout(() => finish(new Error("NEXUS timed out. Please try a shorter request.")), 110000);
    child.on("error", () => finish(new Error("OpenJarvis could not start")));
    child.stdin.on("error", () => finish(new Error("OpenJarvis connection closed")));
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-2000); });
    child.on("close", () => {
      if (!settled) finish(new Error(`OpenJarvis exited before returning a response${stderr.includes("ModuleNotFoundError") ? "; a runtime dependency is missing" : ""}`));
    });
    createInterface({ input: child.stdout }).on("line", async line => {
      if (settled) return;
      try {
        const event = JSON.parse(line);
        if (event.type === "result") return finish(undefined, event.content);
        if (event.type !== "generate" || generated) throw new Error("Invalid OpenJarvis response");
        generated = true;
        if (voice) {
          const result = await client.chat.completions.create({
            model: "gpt-audio", modalities: ["text", "audio"],
            audio: { voice: "alloy", format: "wav" },
            messages: [
              { role: "system", content: prompt },
              { role: "user", content: [{ type: "input_audio", input_audio: { data: voice.audio, format: "wav" } }] },
            ],
          }, { signal: abort.signal });
          const audio = result.choices[0]?.message.audio;
          if (!audio?.data || !audio.transcript) throw new Error("The voice provider returned no spoken reply");
          outputAudio = { data: audio.data, format: "wav" };
          child.stdin.write(JSON.stringify({ content: audio.transcript }) + "\n");
        } else {
          const result = await client.chat.completions.create({
            model: NEXUS_MODEL, max_completion_tokens: 3000,
            response_format: { type: "json_object" },
            messages: [{ role: "system", content: "Follow the NEXUS policy in the user prompt. Return valid JSON only." }, ...event.messages],
          }, { signal: abort.signal });
          const choice = result.choices[0];
          if (choice?.finish_reason !== "stop" || !choice.message.content) throw new Error("NEXUS could not finish this response. Try a narrower question.");
          child.stdin.write(JSON.stringify({ content: choice.message.content }) + "\n");
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error("NEXUS inference failed"));
      }
    });
    child.stdin.write(JSON.stringify({ prompt }) + "\n");
  });
}
