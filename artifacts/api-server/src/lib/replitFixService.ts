import {
  db,
  replitProjectConnectionsTable,
  replitFixJobsTable,
  websitesTable,
  serpRecommendationsTable,
  crawlFindingsTable,
} from "@workspace/db";
import { eq, and, isNull, desc } from "drizzle-orm";
import { decrypt, encrypt } from "./crypto";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { logger } from "./logger";

const REPLIT_API_BASE = "https://replit.com/api/v1";

interface ReplitFileEntry {
  path: string;
  type: "file" | "directory";
}

interface FileEdit {
  path: string;
  content: string;
  reason: string;
}

interface AiFixPlan {
  summary: string;
  edits: FileEdit[];
}

async function replitRequest(
  method: string,
  path: string,
  token: string,
  body?: unknown,
): Promise<Response> {
  const url = `${REPLIT_API_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res;
}

export async function verifyReplitConnection(
  replId: string,
  apiToken: string,
): Promise<{ ok: boolean; replTitle?: string; replUrl?: string; error?: string }> {
  try {
    const res = await replitRequest("GET", `/repls/${replId}`, apiToken);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `Replit API returned ${res.status}: ${text.slice(0, 200)}` };
    }
    const data = (await res.json()) as {
      title?: string;
      slug?: string;
      url?: string;
    };
    return {
      ok: true,
      replTitle: data.title ?? replId,
      replUrl: data.url ?? `https://replit.com/repl/${replId}`,
    };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}

async function getReplFileTree(replId: string, token: string): Promise<ReplitFileEntry[]> {
  const res = await replitRequest("GET", `/repls/${replId}/filetree`, token);
  if (!res.ok) return [];
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) return [];
  return data as ReplitFileEntry[];
}

async function readReplFile(
  replId: string,
  token: string,
  filePath: string,
): Promise<string | null> {
  const encoded = encodeURIComponent(filePath.replace(/^\//, ""));
  const res = await replitRequest("GET", `/repls/${replId}/files/${encoded}`, token);
  if (!res.ok) return null;
  return res.text();
}

async function writeReplFile(
  replId: string,
  token: string,
  filePath: string,
  content: string,
): Promise<boolean> {
  const encoded = encodeURIComponent(filePath.replace(/^\//, ""));
  const res = await replitRequest("PUT", `/repls/${replId}/files/${encoded}`, token, { content });
  return res.ok;
}

async function deployRepl(replId: string, token: string): Promise<boolean> {
  const res = await replitRequest("POST", `/repls/${replId}/deployments`, token, {});
  return res.ok;
}

function isSeoRelevantFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const seoExtensions = [".html", ".htm", ".jsx", ".tsx", ".vue", ".svelte", ".php", ".ejs", ".njk", ".hbs"];
  const seoKeywords = ["index", "layout", "app", "root", "head", "seo", "meta", "template", "page", "home"];
  const hasExt = seoExtensions.some((ext) => lower.endsWith(ext));
  const hasKeyword = seoKeywords.some((kw) => lower.includes(kw));
  return hasExt && hasKeyword;
}

async function buildFixPrompt(
  websiteId: number,
  websiteUrl: string,
  fileContents: Record<string, string>,
): Promise<string> {
  const recs = await db
    .select()
    .from(serpRecommendationsTable)
    .where(eq(serpRecommendationsTable.websiteId, websiteId))
    .limit(20);

  const findings = await db
    .select()
    .from(crawlFindingsTable)
    .where(eq(crawlFindingsTable.websiteId, websiteId))
    .orderBy(desc(crawlFindingsTable.crawlDate))
    .limit(20);

  const recsSummary = recs
    .map(
      (r, i) =>
        `${i + 1}. [${r.recommendationType ?? "ranking"}] ${r.keyword} → ${r.targetPageUrl ?? "N/A"}\n   Action: ${r.actionPlan?.map((s) => s.step).join("; ") ?? "no steps"}`,
    )
    .join("\n");

  const findingsSummary = findings
    .map(
      (f, i) =>
        `${i + 1}. [${f.severity}] ${f.issueType} at ${f.pageUrl}: ${f.detail ?? ""}`,
    )
    .join("\n");

  const filesSection = Object.entries(fileContents)
    .map(([path, content]) => `=== FILE: ${path} ===\n${content.slice(0, 3000)}`)
    .join("\n\n");

  return `You are an SEO and web developer fixing issues in a Replit-hosted website for ${websiteUrl}.

OPEN SEO RECOMMENDATIONS (from TIGON Nexus analytics):
${recsSummary || "No open recommendations."}

OPEN CRAWL ISSUES:
${findingsSummary || "No open crawl issues."}

CURRENT FILE CONTENTS:
${filesSection}

TASK:
Generate precise file edits to fix as many of the above issues as possible. For each edit:
- Only modify what is necessary to address the SEO issues (titles, meta descriptions, H1 tags, canonical tags, structured data)
- Also fix content gaps by adding or improving on-page content where keywords are missing
- Preserve all existing functionality and structure
- Do NOT break any existing JavaScript, CSS imports, or navigation

Respond with a JSON object ONLY (no markdown, no explanation outside the JSON):
{
  "summary": "Brief human-readable description of all changes made",
  "edits": [
    {
      "path": "/path/to/file.html",
      "content": "<complete new file content here>",
      "reason": "Short reason for this change"
    }
  ]
}`;
}

export async function runFixAndDeployJob(jobId: number): Promise<void> {
  await db
    .update(replitFixJobsTable)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(replitFixJobsTable.id, jobId));

  const job = await db.query.replitFixJobsTable.findFirst({
    where: eq(replitFixJobsTable.id, jobId),
  });

  if (!job) {
    logger.error({ jobId }, "replitFix: job not found");
    return;
  }

  const project = await db.query.replitProjectConnectionsTable.findFirst({
    where: eq(replitProjectConnectionsTable.id, job.projectId),
  });

  if (!project) {
    await db
      .update(replitFixJobsTable)
      .set({ status: "failed", error: "Project not found", completedAt: new Date() })
      .where(eq(replitFixJobsTable.id, jobId));
    return;
  }

  const token = decrypt(project.apiTokenEncrypted);

  try {
    if (!project.websiteId) {
      throw new Error("No website linked to this Replit project. Link a website first.");
    }

    const website = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, project.websiteId),
    });

    if (!website) {
      throw new Error("Linked website not found.");
    }

    logger.info({ jobId, replId: project.replId }, "replitFix: fetching file tree");
    const fileTree = await getReplFileTree(project.replId, token);

    const relevantPaths = fileTree
      .filter((f) => f.type === "file" && isSeoRelevantFile(f.path))
      .slice(0, 8)
      .map((f) => f.path);

    if (relevantPaths.length === 0) {
      // Fall back to reading common default files
      const defaults = ["/index.html", "/public/index.html", "/src/index.html", "/src/App.tsx", "/src/App.jsx"];
      for (const p of defaults) {
        relevantPaths.push(p);
      }
    }

    const fileContents: Record<string, string> = {};
    for (const filePath of relevantPaths) {
      const content = await readReplFile(project.replId, token, filePath);
      if (content !== null) {
        fileContents[filePath] = content;
      }
    }

    if (Object.keys(fileContents).length === 0) {
      throw new Error(
        "Could not read any files from the Replit project. Check that the API token has file access.",
      );
    }

    logger.info({ jobId, fileCount: Object.keys(fileContents).length }, "replitFix: generating fix plan");
    const prompt = await buildFixPrompt(project.websiteId, website.domain, fileContents);

    const message = await anthropic.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 8192,
      messages: [{ role: "user", content: prompt }],
    });

    const rawText =
      message.content[0]?.type === "text" ? message.content[0].text.trim() : "";

    let fixPlan: AiFixPlan;
    try {
      const jsonStart = rawText.indexOf("{");
      const jsonEnd = rawText.lastIndexOf("}");
      const jsonStr = rawText.slice(jsonStart, jsonEnd + 1);
      fixPlan = JSON.parse(jsonStr) as AiFixPlan;
    } catch {
      throw new Error(`AI returned unparseable response: ${rawText.slice(0, 300)}`);
    }

    if (!fixPlan.edits || fixPlan.edits.length === 0) {
      throw new Error("AI found no changes to apply.");
    }

    logger.info({ jobId, editCount: fixPlan.edits.length }, "replitFix: applying edits");
    const applied: FileEdit[] = [];
    const failed: { path: string; error: string }[] = [];

    for (const edit of fixPlan.edits) {
      const ok = await writeReplFile(project.replId, token, edit.path, edit.content);
      if (ok) {
        applied.push(edit);
      } else {
        failed.push({ path: edit.path, error: "Replit API write failed" });
      }
    }

    if (applied.length === 0) {
      throw new Error("All file writes failed. Check Replit API token permissions.");
    }

    logger.info({ jobId }, "replitFix: triggering deployment");
    const deployed = await deployRepl(project.replId, token);

    await db
      .update(replitProjectConnectionsTable)
      .set({
        lastFixAt: new Date(),
        lastDeployAt: deployed ? new Date() : project.lastDeployAt,
        updatedAt: new Date(),
      })
      .where(eq(replitProjectConnectionsTable.id, project.id));

    const summary = `${fixPlan.summary}${deployed ? " • Deployment triggered." : " • Warning: deployment trigger failed — redeploy manually."}${failed.length > 0 ? ` • ${failed.length} file(s) could not be written.` : ""}`;

    await db
      .update(replitFixJobsTable)
      .set({
        status: "completed",
        summary,
        fixesApplied: applied as unknown as Record<string, unknown>[],
        completedAt: new Date(),
      })
      .where(eq(replitFixJobsTable.id, jobId));
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    logger.error({ jobId, err: errorMsg }, "replitFix: job failed");
    await db
      .update(replitFixJobsTable)
      .set({ status: "failed", error: errorMsg, completedAt: new Date() })
      .where(eq(replitFixJobsTable.id, jobId));
  }
}

export { encrypt };
