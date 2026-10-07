import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { logger } from "./logger";
import { startLocalModel } from "./nexusLocal";
import { prepareNexusOpenclawProfile } from "./nexusOpenclawProfile";
let root = process.cwd();
while (!existsSync(resolve(root, "attached_assets/openclaw-main_1791386384474.zip")) && dirname(root) !== root) root = dirname(root);
export const OPENCLAW_PREFIX = "/api/nexus/openclaw";
export const OPENCLAW_TARGET = "http://127.0.0.1:18789";
let started = false;
function engineDir() {
  return resolve(root, ".cache/openclaw-release/node_modules/openclaw");
}
export function openclawInstalled() {
  return existsSync(resolve(root, ".cache/openclaw-release/.nexus-ready")) &&
    existsSync(resolve(engineDir(), "dist/entry.js"));
}
export async function openclawReady() {
  try { const r = await fetch(`${OPENCLAW_TARGET}${OPENCLAW_PREFIX}/`, { signal: AbortSignal.timeout(1500) }); return r.ok; }
  catch { return false; }
}
export async function startOpenclaw(origin: string) {
  if (started || !openclawInstalled()) return;
  started = true;
  await startLocalModel();
  const state = resolve(root, ".cache/nexus-openclaw-state");
  await mkdir(state, { recursive: true });
  await prepareNexusOpenclawProfile(state);
  const configPath = resolve(state, "openclaw.json");
  let savedUi: unknown;
  try {
    const saved = JSON.parse(await readFile(configPath, "utf8"));
    if (saved.ui && typeof saved.ui === "object" && !Array.isArray(saved.ui)) savedUi = saved.ui;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      started = false;
      throw new Error("OpenClaw settings could not be read; refusing to overwrite them.");
    }
  }
  const config = {
    ...(savedUi ? { ui: savedUi } : {}),
    gateway: { mode: "local", bind: "loopback", port: 18789,
      trustedProxies: ["127.0.0.1", "::1"],
      auth: { mode: "trusted-proxy", trustedProxy: { userHeader: "x-forwarded-user", requiredHeaders: ["x-forwarded-proto", "x-forwarded-host"], allowLoopback: true, deviceAutoApprove: { enabled: true, scopes: ["operator.read", "operator.write"] } } },
      controlUi: { basePath: OPENCLAW_PREFIX, allowedOrigins: [origin] },
    },
    tools: { deny: ["*"] },
    skills: { allowBundled: [] },
    agents: { defaults: { model: { primary: "nexus-local/qwen2.5:1.5b" }, workspace: resolve(state, "workspace"), skipBootstrap: true, bootstrapMaxChars: 1000, bootstrapTotalMaxChars: 2000, timeoutSeconds: 210 }, list: [{ id: "main", identity: { name: "NEXUS" } }] },
    models: { providers: { "nexus-local": { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "local-only", timeoutSeconds: 180, models: [{ id: "qwen2.5:1.5b", name: "NEXUS local", contextWindow: 16384, maxTokens: 512 }] } } },
  };
  await writeFile(configPath, JSON.stringify(config, null, 2));
  if (await openclawReady()) return;
  // No TIGON provider or database credentials are passed into this engine.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => ["PATH", "LANG", "LD_LIBRARY_PATH", "HOME"].includes(key)));
  const child = spawn("npm", ["exec", "--yes", "--package=node@24.16.0", "--", "node", resolve(engineDir(), "openclaw.mjs"), "gateway", "--port", "18789"], {
    cwd: state, env: { ...env, OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_STATE_DIR: state }, stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", data => logger.info({ engine: "openclaw", output: data.toString().slice(0, 2000) }, "OpenClaw"));
  child.stderr.on("data", data => logger.warn({ engine: "openclaw", output: data.toString().slice(0, 2000) }, "OpenClaw"));
  child.on("error", () => { started = false; });
  child.on("exit", () => { started = false; });
  process.once("exit", () => child.kill());
}
