import Anthropic, { toFile } from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { logger } from "./logger";

export type GeoProvider = "claude" | "openai" | "gemini";

export async function generateGeoText(provider: GeoProvider, prompt: string) {
  if (provider === "claude") {
    const result = await anthropic.messages.create({
      model: "claude-sonnet-4-6", max_tokens: 8192,
      messages: [{ role: "user", content: prompt }],
    }, { timeout: 240000 });
    if (result.stop_reason === "max_tokens") throw new Error("Analysis exceeded its output limit. Choose a narrower mode.");
    return result.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  }
  if (provider === "openai") {
    if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) throw new Error("OpenAI is not configured");
    const client = new OpenAI({
      apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL, timeout: 240000, maxRetries: 2,
    });
    const result = await client.chat.completions.create({
      model: "gpt-5-mini", max_completion_tokens: 8192,
      messages: [{ role: "user", content: prompt }],
    });
    if (result.choices[0]?.finish_reason !== "stop") throw new Error("OpenAI did not finish the analysis.");
    return result.choices[0]?.message.content ?? "";
  }
  if (!process.env.AI_INTEGRATIONS_GEMINI_BASE_URL) throw new Error("Gemini is not configured");
  const client = new GoogleGenAI({
    apiKey: process.env.AI_INTEGRATIONS_GEMINI_API_KEY,
    httpOptions: { baseUrl: process.env.AI_INTEGRATIONS_GEMINI_BASE_URL, apiVersion: "", timeout: 240000 },
  });
  const result = await client.models.generateContent({
    model: "gemini-2.5-flash", contents: prompt, config: { maxOutputTokens: 8192 },
  });
  if (result.candidates?.[0]?.finishReason !== "STOP") throw new Error("Gemini did not finish the analysis.");
  return result.text ?? "";
}

export type ScriptResult = { report: string; commands: { stdout: string; stderr: string; returnCode: number }[] };

export async function executeHostedSkill(filename: string, source: string, evidence: unknown, instructions: string): Promise<ScriptResult> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Direct Anthropic API key is required for hosted execution");
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: "https://api.anthropic.com", timeout: 240000, maxRetries: 2 });
  const uploaded: string[] = [];
  try {
    // Validate the direct credential before Files API: an unavailable Files endpoint
    // can otherwise obscure an invalid key with a misleading 404 response.
    try { await client.models.list({ limit: 1 }); }
    catch (error) {
      if (error instanceof Anthropic.APIError && error.status === 401) {
        throw new Error("Anthropic rejected the direct API key. Replace ANTHROPIC_API_KEY with a valid Anthropic Console key to enable script execution.");
      }
      throw error;
    }
    const script = await client.beta.files.upload({ file: await toFile(Buffer.from(source), filename, { type: "text/plain" }) });
    uploaded.push(script.id);
    const data = await client.beta.files.upload({ file: await toFile(Buffer.from(JSON.stringify(evidence)), "nexus-evidence.json", { type: "application/json" }) });
    uploaded.push(data.id);
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{
      role: "user", content: [
        { type: "text", text: `Execute the uploaded script exactly as supplied in the hosted sandbox. Do not rewrite or simulate it. Use nexus-evidence.json as input where supported. You have no network or Nexus credentials. If required dependencies, runtime or network access are unavailable, explain that and do not claim success. Return a concise execution report. User arguments/context: ${instructions || "Use --help first to determine required input, then run with the supplied evidence if supported."}` },
        { type: "container_upload", file_id: script.id },
        { type: "container_upload", file_id: data.id },
      ],
    }];
    let report = "";
    let invokedScript = false;
    const commands: ScriptResult["commands"] = [];
    let container: string | undefined;
    for (let turn = 0; turn < 3; turn++) {
      const result = await client.beta.messages.create({
        model: "claude-sonnet-4-6", max_tokens: 8192,
        betas: ["files-api-2025-04-14"],
        tools: [{ type: "code_execution_20250825", name: "code_execution" }],
        messages, ...(container ? { container } : {}),
      });
      for (const block of result.content) {
        if (block.type === "server_tool_use" && block.name === "bash_code_execution") {
          const command = (block.input as { command?: string }).command ?? "";
          if (command.includes(filename) && !command.includes("--help") && !/^\s*(cat|head|tail|ls)\b/.test(command)) invokedScript = true;
        }
        if (block.type === "text") report += block.text + "\n";
        if (block.type === "bash_code_execution_tool_result") {
          if (block.content.type === "bash_code_execution_result") {
            commands.push({ stdout: block.content.stdout, stderr: block.content.stderr, returnCode: block.content.return_code });
          } else {
            throw new Error(`Hosted execution failed: ${block.content.error_code}`);
          }
        }
      }
      if (result.stop_reason === "pause_turn") {
        container = result.container?.id;
        messages.push({ role: "assistant", content: result.content });
        continue;
      }
      if (result.stop_reason === "max_tokens") throw new Error("Hosted execution report was truncated.");
      if (!commands.length) throw new Error(`No script execution was returned. ${report.slice(0, 1000)}`);
      if (!invokedScript) throw new Error(`The uploaded script was not executed beyond inspection/help. ${report.slice(0, 1800)}`);
      if (commands.some((c) => c.returnCode !== 0)) throw new Error(`Script returned a non-zero exit code. ${report.slice(0, 1800)}\n${commands.map((c) => c.stderr).join("\n").slice(0, 1800)}`);
      return { report, commands };
    }
    throw new Error("Hosted execution exceeded the maximum continuation count.");
  } finally {
    await Promise.all(uploaded.map((id) => client.beta.files.delete(id).catch((err) => {
      logger.warn({ err, fileId: id }, "Could not remove temporary Anthropic skill file");
    })));
  }
}
