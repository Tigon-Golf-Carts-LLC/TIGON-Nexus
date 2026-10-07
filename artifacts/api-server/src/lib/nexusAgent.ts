import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { promisify } from "node:util";
import OpenAI from "openai";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { LOCAL_MODEL, LOCAL_URL, localAvailable } from "./nexusLocal";

export const NEXUS_MODEL = LOCAL_MODEL;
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
export async function runNexusAgent(prompt: string, voice?: VoiceInput, provider: "local" | "claude" = "local") {
  if (voice && provider === "local") throw new Error("Local voice is not installed. No paid service was called.");
  const client = voice ? new OpenAI({
    apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
    baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    timeout: 90000, maxRetries: 0,
  }) : undefined;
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
          const result = await client!.chat.completions.create({
            model: "gpt-audio", modalities: ["text", "audio"],
            audio: { voice: "alloy", format: "wav" },
            messages: [
              { role: "system", content: prompt },
              { role: "user", content: [{ type: "input_audio", input_audio: { data: voice.audio, format: "wav" } }] },
            ],
          }, { signal: abort.signal, maxRetries: 0 });
          const audio = result.choices[0]?.message.audio;
          if (!audio?.data || !audio.transcript) throw new Error("The voice provider returned no spoken reply");
          outputAudio = { data: audio.data, format: "wav" };
          child.stdin.write(JSON.stringify({ content: audio.transcript }) + "\n");
        } else if (provider === "claude") {
          const result = await anthropic.messages.create({
            model: "claude-sonnet-4-6", max_tokens: 3000,
            system: "Follow the NEXUS policy. Return a JSON object with reply and action, without markdown fences.",
            messages: [{ role: "user", content: prompt }],
          }, { signal: abort.signal, maxRetries: 0 });
          if (result.stop_reason === "max_tokens") throw new Error("Claude's response exceeded its limit.");
          child.stdin.write(JSON.stringify({ content: result.content.filter(b => b.type === "text").map(b => b.text).join("") }) + "\n");
        } else {
          if (!await localAvailable()) throw new Error("The local model is unavailable. No paid fallback was used.");
          const response = await fetch(`${LOCAL_URL}/api/chat`, {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: abort.signal,
            body: JSON.stringify({ model: LOCAL_MODEL, stream: false, messages: [{ role: "system", content: "You are NEXUS. Answer the user's last question helpfully. Use authoritative totals, never count the sample records. If evidence is missing say so. Never return null as your reply. Return JSON with reply (a natural-language answer) and action null." }, ...event.messages],
              format: { type: "object", properties: { reply: { type: "string" }, action: { type: "null" } }, required: ["reply", "action"], additionalProperties: false },
              options: { num_ctx: 8192, num_predict: 700, num_thread: 4, temperature: 0.2 } }),
          });
          if (!response.ok) throw new Error("Local inference failed. No paid fallback was used.");
          const result = await response.json() as { done?: boolean; done_reason?: string; message?: { content: string } };
          if (!result.done || result.done_reason === "length" || !result.message?.content) throw new Error("Local response was incomplete. Try a shorter question.");
          child.stdin.write(JSON.stringify({ content: result.message.content }) + "\n");
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error("NEXUS inference failed"));
      }
    });
    child.stdin.write(JSON.stringify({ prompt }) + "\n");
  });
}
