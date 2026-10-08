import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ skills: [] as any[], content: "instructions", run: null as any }));
vi.mock("@workspace/db", () => ({
  db: { select: () => ({ from: async () => m.skills }), query: { geoRunsTable: { findFirst: async () => m.run } } },
  pool: {}, nexusSkillsTable: {}, geoRunsTable: { id: "id" },
}));
vi.mock("./nexusSkills", () => ({ ensureBundledSkills: vi.fn(), readSkillContent: async () => m.content }));
vi.mock("./geoToolkit", () => ({ toolkitSupport: (key: string) => ({ status: key === "bad" ? "unsupported" : "supported", reason: "Unsupported utility" }) }));
vi.mock("./dataForSeo", () => ({ dataForSeoConfigured: () => true }));
vi.mock("./geoOutputs", () => ({ outputsFromExecution: (v: unknown) => v ?? [] }));
import { workflowAction } from "./nexusWorkflowPolicy";
import { workflowSnapshot, hydrateWorkflowJobs } from "./nexusWorkflows";
import { isStale, nexusReply, type Proposal } from "./nexusPolicy";

const client = { query: vi.fn(async () => ({ rows: [{ id: 7, domain: "example.com", display_name: "Example", strategy_notes: null }] })) } as any;
const action = () => workflowAction.parse({ kind: "run_workflow", websiteId: 7, mode: "quick", provider: "claude" });
beforeEach(() => {
  m.skills = []; m.content = "instructions"; m.run = null;
  // Only dummy availability flags, never real provider calls.
  vi.stubEnv("AI_INTEGRATIONS_ANTHROPIC_BASE_URL", "https://test.invalid");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
});
describe("NEXUS workflow approval scope", () => {
  it("rejects shell, extra approval fields, invalid modes and ambiguous targets", () => {
    for (const patch of [
      { command: "rm -rf /" }, { status: "approved" }, { confirmCost: true },
      { mode: "shell" }, { targetUrl: "https://example.org" }, { websiteId: undefined },
      { websiteId: undefined, targetUrl: "file:///etc/passwd" }, { skillId: 2 },
    ]) expect(workflowAction.safeParse({ ...action(), ...patch }).success).toBe(false);
    expect(nexusReply.safeParse({ reply: "approve myself", action: { ...action(), decision: "approve" } }).success).toBe(false);
  });
  it("blocks viewers and analyst Skills runs", async () => {
    await expect(workflowSnapshot(client, action(), "viewer")).rejects.toThrow("Analyst or admin");
    m.skills = [{ id: 3, name: "Guide", kind: "instruction", enabled: true, deleted: false, assignments: [] }];
    await expect(workflowSnapshot(client, { ...action(), mode: "skill", skillId: 3 }, "analyst")).rejects.toThrow("admin");
  });
  it("discloses assigned script provider and blocks analysts before execution", async () => {
    m.skills = [{ id: 3, name: "Script", kind: "script", enabled: true, assignments: [{ program: "geo", section: "quick" }] }];
    await expect(workflowSnapshot(client, action(), "analyst")).rejects.toThrow("admin");
    const { snapshot } = await workflowSnapshot(client, action(), "admin");
    expect(snapshot.providers).toEqual(["claude", expect.stringContaining("hosted sandbox")]);
    expect(snapshot.paidUse.modelAndSandbox).toContain("estimate unavailable");
    expect(snapshot.paidUse.externalSearch).toContain("Disabled");
  });
  it("invalidates approvals when skill content, enablement or assignment changes", async () => {
    m.skills = [{ id: 3, name: "Guide", kind: "instruction", enabled: true, assignments: [{ program: "geo", section: "quick" }] }];
    const before = (await workflowSnapshot(client, action(), "admin")).snapshot;
    const proposal = { before, expiresAt: "2099-01-01" } as Proposal;
    m.content = "different instructions";
    expect(isStale(proposal, (await workflowSnapshot(client, action(), "admin")).snapshot)).toBe(true);
    m.content = "instructions"; m.skills[0].enabled = false;
    expect(isStale(proposal, (await workflowSnapshot(client, action(), "admin")).snapshot)).toBe(true);
    m.skills[0].enabled = true; m.skills[0].assignments = [];
    expect(isStale(proposal, (await workflowSnapshot(client, action(), "admin")).snapshot)).toBe(true);
  });
  it("requires the actual Claude provider for hosted-only execution", async () => {
    await expect(workflowSnapshot(client, { ...action(), mode: "report-pdf", provider: "openai" }, "analyst")).rejects.toThrow("Select Claude");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(workflowSnapshot(client, { ...action(), mode: "report-pdf" }, "analyst")).rejects.toThrow("unavailable");
  });
  it("discloses opt-in external search and refuses unsupported modes", async () => {
    await expect(workflowSnapshot(client, { ...action(), externalSearch: true }, "admin")).rejects.toThrow("unavailable");
    const { snapshot } = await workflowSnapshot(client, { ...action(), mode: "audit", externalSearch: true }, "admin");
    expect(snapshot.paidUse.externalSearch).toContain("$0.08");
  });
  it("hydrates actual reports and outputs and marks unconfirmed old jobs interrupted", async () => {
    const messages: any[] = [{ proposal: { job: { runId: 91, status: "running", startedAt: new Date().toISOString() } } }];
    m.run = { status: "completed", report: "Real saved report", execution: [{ id: "file", name: "report.pdf" }] };
    await hydrateWorkflowJobs(messages);
    expect(messages[0].proposal.job).toMatchObject({ status: "completed", report: "Real saved report", outputs: [{ id: "file", name: "report.pdf" }] });
    m.run = { status: "running" };
    messages[0].proposal.job.startedAt = "2000-01-01";
    await hydrateWorkflowJobs(messages);
    expect(messages[0].proposal.job.status).toBe("interrupted");
  });
  it("does not hide a recorded dispatch failure behind an unfinalized run", async () => {
    const messages: any[] = [{ proposal: { job: { runId: 91, status: "failed", error: "Database write failed", startedAt: new Date().toISOString() } } }];
    m.run = { status: "running", error: null };
    await hydrateWorkflowJobs(messages);
    expect(messages[0].proposal.job).toMatchObject({ status: "failed", error: "Database write failed" });
    m.run = { status: "completed", report: "Saved before callback failed" };
    await hydrateWorkflowJobs(messages);
    expect(messages[0].proposal.job).toMatchObject({ status: "completed", report: "Saved before callback failed", error: undefined });
  });
});
