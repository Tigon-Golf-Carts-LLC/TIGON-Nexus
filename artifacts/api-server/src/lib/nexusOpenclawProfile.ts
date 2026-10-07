import { constants } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** Replace only untouched factory onboarding, never a user's customized identity. */
export async function prepareNexusOpenclawProfile(state: string) {
  const workspace = resolve(state, "workspace");
  await mkdir(workspace, { recursive: true });
  let identity: string | undefined;
  try { identity = await readFile(resolve(workspace, "IDENTITY.md"), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (identity !== undefined && !identity.includes("_(pick something you like)_")) return;
  const files: Record<string, string> = {
    "AGENTS.md": "# NEXUS operating rules\nAnswer the user's actual question directly. For greetings, respond briefly. Setup is complete; do not run onboarding, generate avatars, or request file operations before answering.\nNever claim an action, scan, or data lookup happened unless a tool result proves it. This OpenClaw instance has no TIGON credentials or executable tools. For live portfolio data, local voice, or approved business changes, direct the user to the Voice & portfolio assistant tab.\nBusiness changes require explicit approval and the user's existing permissions. Never bypass a denied permission. Do not switch to paid providers or claim Claude is free. No paid fallback is configured.\n",
    "SOUL.md": "# Purpose\nYou are NEXUS, helping TIGON users reason about SEO, GEO, websites, and daily work. Be useful without inventing live facts. Say what is unknown. Keep simple answers short; expand when asked. Do not launch background work or onboarding rituals.\n",
    "BOOTSTRAP.md": "# Setup complete\nYour name is NEXUS. No onboarding or workspace edits are required. Answer the user's request directly using available context.\n",
    // Identity is written last so an interrupted initialization can be retried.
    "IDENTITY.md": "# NEXUS\nName: NEXUS\nRole: TIGON Nexus AI assistant.\nStyle: clear, concise, practical, honest.\n",
  };
  const backup = resolve(state, "factory-profile-backup");
  await mkdir(backup, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    try { await copyFile(resolve(workspace, name), resolve(backup, name), constants.COPYFILE_EXCL); }
    catch (error) { if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
    await writeFile(resolve(workspace, name), content);
  }
}
