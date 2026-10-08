import { createHash } from "node:crypto";
import { pool, db, nexusSkillsTable, geoRunsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { ensureBundledSkills, readSkillContent } from "./nexusSkills";
import { toolkitSupport } from "./geoToolkit";
import { GEO_SEARCH_ESTIMATE_USD, GEO_SEARCH_MODES, GEO_SEARCH_LIMIT } from "./geoSearch";
import { dataForSeoConfigured } from "./dataForSeo";
import { outputsFromExecution } from "./geoOutputs";
import { type WorkflowAction, WorkflowInputError } from "./nexusWorkflowPolicy";
import { type Proposal, type NexusMessage } from "./nexusPolicy";
import { type PoolClient } from "@workspace/db";

export async function workflowSnapshot(client: PoolClient, action: WorkflowAction, role?: string) {
  if (role !== "admin" && role !== "analyst") throw new WorkflowInputError("Analyst or admin permission is required.", 403);
  await ensureBundledSkills();
  const target = action.websiteId
    ? (await client.query("SELECT id,domain,display_name,strategy_notes FROM websites WHERE id=$1", [action.websiteId])).rows[0]
    : { url: action.targetUrl };
  if (!target) throw new WorkflowInputError("Website no longer exists.", 404);
  const all = await db.select().from(nexusSkillsTable);
  const skills = all.filter(s => !s.deleted && s.enabled && (
    s.id === action.skillId || s.assignments.some(a =>
      a.program === (action.mode === "skill" ? "skills" : "geo") &&
      (a.section === "all" || a.section === (action.mode === "skill" ? "instructions" : action.mode))) &&
      (s.kind === "instruction" || (action.mode !== "skill" && action.mode !== "report-pdf" && s.kind === "script"))
  )).sort((a, b) => a.id - b.id);
  const chosen = skills.find(s => s.id === action.skillId);
  if (action.mode === "skill" && (!chosen || chosen.kind === "reference")) throw new WorkflowInputError("Select an enabled instruction or executable skill.");
  const scripts = skills.filter(s => s.kind === "script");
  if ((action.mode === "skill" || scripts.length) && role !== "admin") throw new WorkflowInputError("An admin must run Skills or sections with executable skills.", 403);
  if (scripts.length > 3) throw new WorkflowInputError("Assign at most three executable skills per run.");
  for (const s of scripts) {
    if (s.bundledKey && toolkitSupport(s.bundledKey).status === "unsupported") throw new WorkflowInputError(toolkitSupport(s.bundledKey).reason);
  }
  const hosted = action.mode === "report-pdf" || scripts.length > 0;
  const text = action.mode !== "report-pdf" && chosen?.kind !== "script";
  const provider = text ? action.provider : "claude";
  if (!text && action.provider !== "claude") throw new WorkflowInputError("This workflow uses Claude hosted execution. Select Claude.");
  const key = { claude: "AI_INTEGRATIONS_ANTHROPIC_BASE_URL", openai: "AI_INTEGRATIONS_OPENAI_BASE_URL", gemini: "AI_INTEGRATIONS_GEMINI_BASE_URL" }[provider];
  if (text && !process.env[key]) throw new WorkflowInputError("The selected text provider is unavailable.");
  if (hosted && !process.env.ANTHROPIC_API_KEY) throw new WorkflowInputError("Claude hosted execution is unavailable.");
  if (action.externalSearch && (!GEO_SEARCH_MODES.includes(action.mode) || !dataForSeoConfigured())) throw new WorkflowInputError("Paid external search is unavailable for this mode.");
  const preparedSkills = await Promise.all(skills.map(async s => ({ ...s, content: await readSkillContent(s) })));
  const snapshot = {
    target,
    scope: action.mode,
    instructions: action.instructions,
    providers: [ ...(text ? [provider] : []), ...(hosted ? ["Claude hosted sandbox (no application-server shell)"] : []) ],
    skills: preparedSkills.map(s => ({ id: s.id, name: s.name, kind: s.kind, assignments: s.assignments, hash: createHash("sha256").update(s.content).digest("hex") })),
    paidUse: {
      modelAndSandbox: "Metered paid use. Reliable dollar estimate unavailable; charges depend on tokens and sandbox usage. Provider SDKs may retry transient requests. Failed workflows are not automatically rerun.",
      externalSearch: action.externalSearch ? `DataForSEO: estimated $${GEO_SEARCH_ESTIMATE_USD}, up to ${GEO_SEARCH_LIMIT} queries (estimate, not a cap).` : "Disabled; no paid external search.",
    },
  };
  const preparedSite = action.websiteId ? {
    id: target.id as number, domain: target.domain as string,
    displayName: target.display_name as string | null, strategyNotes: target.strategy_notes as string | null,
  } : { id: null, domain: action.targetUrl!, displayName: new URL(action.targetUrl!).hostname, strategyNotes: null };
  return { snapshot, preparedSkills, preparedSite };
}

// Update only the specific proposal under a row lock so concurrent chat cannot erase job state.
export async function updateWorkflowJob(conversationId: string, proposalId: string, patch: Partial<NonNullable<Proposal["job"]>>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query("SELECT messages FROM nexus_conversations WHERE id=$1 FOR UPDATE", [conversationId])).rows[0];
    if (!row) throw new Error("Conversation no longer exists; workflow cancelled.");
    const proposal = (row.messages as NexusMessage[]).find(m => m.proposal?.id === proposalId)?.proposal;
    if (!proposal?.job || proposal.status !== "approved") throw new Error("Approved workflow no longer exists.");
    Object.assign(proposal.job, patch);
    await client.query("UPDATE nexus_conversations SET messages=$1::jsonb,updated_at=now() WHERE id=$2", [JSON.stringify(row.messages), conversationId]);
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}

export async function hydrateWorkflowJobs(messages: NexusMessage[]) {
  for (const m of messages) {
    const job = m.proposal?.job;
    if (!job) continue;
    if (job.runId) {
      const run = await db.query.geoRunsTable.findFirst({ where: eq(geoRunsTable.id, job.runId) });
      if (run) {
        // A failure persisting the run may leave its row "running". Do not hide
        // the independently recorded dispatch failure behind that stale row.
        if (run.status !== "running" || job.status !== "failed") {
          job.status = run.status as typeof job.status;
          job.error = run.error ?? undefined;
        }
        job.report = run.report ?? undefined;
        job.outputs = outputsFromExecution(run.execution).map(o => ({ id: o.id, name: o.name }));
      }
    }
    // A killed process must not be represented as successful or automatically retried (paid work).
    if ((job.status === "queued" || job.status === "running") && Date.now() - Date.parse(job.startedAt) > 60 * 60_000) {
      job.status = "interrupted";
      job.error = "No completion confirmed within one hour. Execution may have been interrupted. Check GEO run history before requesting another paid run.";
    }
  }
}
