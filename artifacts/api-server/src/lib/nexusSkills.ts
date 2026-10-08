import { randomUUID } from "node:crypto";
import { db, nexusSkillsTable, type SkillAssignment } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { storageClient } from "./backupStorage";
import geoBundle from "./geoBundle.json";
import salesBundle from "./salesBundle.json";
import { parseBrand, brandState, type BrandConfig } from "./toolkitBrand";
const bundle = [...geoBundle, ...salesBundle];

function brandFile() {
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!base) throw new Error("Private App Storage is not configured");
  return storedFile(`${base}/nexus-skills/agency-brand.json`);
}

export async function readToolkitBrand() {
  try {
    const [bytes] = await brandFile().download();
    return brandState(parseBrand(bytes.toString("utf8")));
  } catch (error) {
    if ((error as { code?: number }).code === 404) return brandState();
    throw error; // Storage/validation failures must not silently use example branding.
  }
}

export async function saveToolkitBrand(config: BrandConfig) {
  const state = brandState(config);
  await brandFile().save(state.configJson, { resumable: false, contentType: "application/json" });
  return state;
}

export async function resetToolkitBrand() {
  await brandFile().delete({ ignoreNotFound: true });
}

export function skillKind(filename: string): "script" | "instruction" | "reference" {
  if (/\.(py|js|ts|sh)$/i.test(filename)) return "script";
  if (/\.(md|txt)$/i.test(filename)) return "instruction";
  return "reference";
}

function defaultAssignments(path: string): SkillAssignment[] {
  if (path === "sales-team/sales/SKILL.md") return [{ program: "sales", section: "all" }];
  const salesMode = path.match(/^sales-team\/skills\/sales-([^/]+)\/SKILL.md$/)?.[1];
  if (salesMode) return [{ program: "sales", section: salesMode }];
  const salesAgent = path.match(/^sales-team\/agents\/sales-([^/]+)\.md$/)?.[1];
  if (salesAgent) return [{ program: "sales", section: `agent-${salesAgent}` }];
  const template = path.match(/^sales-team\/templates\/([^/]+)\.md$/)?.[1];
  if (template) {
    const section = template.startsWith("outreach-") ? "outreach" : template === "meeting-prep" ? "prep" : template === "objection-playbook" ? "objections" : "proposal";
    return [{ program: "sales", section }];
  }
  if (path === "geo/SKILL.md") return [{ program: "geo", section: "all" }];
  const mode = path.match(/^skills\/geo-([^/]+)\/SKILL.md$/)?.[1];
  if (!mode) return [];
  const aliases: Record<string, string> = { "brand-mentions": "brands", "platform-optimizer": "platforms" };
  return [{ program: "geo", section: aliases[mode] ?? mode }];
}

// Idempotent inserts only: never overwrite edits or resurrect deleted files.
export async function ensureBundledSkills() {
  await db.insert(nexusSkillsTable).values(bundle.map((file) => ({
    name: file.path.replace(/\/SKILL\.md$/, "").replace(/^skills\//, ""),
    filename: file.path.split("/").pop()!,
    kind: skillKind(file.path),
    bundledKey: file.path,
    assignments: defaultAssignments(file.path),
  }))).onConflictDoNothing();
}

function storedFile(path: string) {
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!base || !path.startsWith(`${base}/nexus-skills/`)) throw new Error("Invalid skill storage path");
  const [bucket, ...parts] = path.replace(/^\//, "").split("/");
  return storageClient.bucket(bucket).file(parts.join("/"));
}

export async function storeSkillContent(content: string) {
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!base) throw new Error("Private App Storage is not configured");
  const path = `${base}/nexus-skills/${randomUUID()}`;
  await storedFile(path).save(content, { resumable: false, contentType: "text/plain; charset=utf-8" });
  return path;
}

export async function deleteSkillContent(path: string) {
  await storedFile(path).delete({ ignoreNotFound: true });
}

export async function readSkillContent(skill: typeof nexusSkillsTable.$inferSelect) {
  if (skill.storagePath) {
    const [data] = await storedFile(skill.storagePath).download();
    return data.toString("utf8");
  }
  const file = bundle.find((item) => item.path === skill.bundledKey);
  if (!file) throw new Error("Skill source file is unavailable");
  return file.content;
}

export async function assignedSkillInstructions(program: string, section: string) {
  await ensureBundledSkills();
  const rows = await db.select().from(nexusSkillsTable).where(and(
    eq(nexusSkillsTable.deleted, false), eq(nexusSkillsTable.enabled, true),
  ));
  const assigned = rows.filter((skill) => skill.kind === "instruction" &&
    skill.assignments.some((a) => a.program === program && (a.section === "all" || a.section === section)));
  const texts = await Promise.all(assigned.map(async (s) => `## ${s.name}\n${await readSkillContent(s)}`));
  const content = texts.join("\n\n");
  if (content.length > 160_000) throw new Error("Assigned skills exceed the 160 KB analysis limit. Disable or unassign some skills.");
  return { ids: assigned.map((s) => s.id), content };
}
