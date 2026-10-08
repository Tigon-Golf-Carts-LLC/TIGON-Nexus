import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
const m = vi.hoisted(() => ({
  role: "analyst", row: null as any, snapshot: { target: "example.com", paidUse: "Metered" },
  execute: vi.fn(), snapshotFn: vi.fn(), update: vi.fn(), commitFail: false, backup: null as any,
}));
vi.mock("@workspace/db", () => ({
  pool: { connect: async () => ({ release: vi.fn(), query: async (sql: string, values?: any[]) => {
    if (sql === "BEGIN") m.backup = structuredClone(m.row);
    if (sql === "ROLLBACK") m.row = m.backup;
    if (sql === "COMMIT" && m.commitFail) throw new Error("commit failed");
    if (sql.includes("pg_try_advisory")) return { rows: [{ acquired: true }] };
    if (sql.startsWith("SELECT * FROM nexus_conversations")) return { rows: m.row && values?.[1] === 1 ? [m.row] : [] };
    if (sql.startsWith("UPDATE nexus_conversations")) { m.row.messages = JSON.parse(values![0]); return { rows: [m.row] }; }
    return { rows: [] };
  } }) },
}));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.userId = req.headers["x-other-user"] ? 2 : 1; req.userRole = m.role; next(); },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/nexusAgent", () => ({ runNexusAgent: vi.fn(), checkNexusRuntime: vi.fn(), NEXUS_MODEL: "test" }));
vi.mock("../lib/nexusLocal", () => ({ startLocalModel: vi.fn(), localAvailable: vi.fn() }));
vi.mock("../lib/nexusSpeechUsage", () => ({ speechUsage: vi.fn(), setSpeechQuota: vi.fn(), SpeechQuotaError: class extends Error {} }));
vi.mock("../lib/nexusElevenLabs", () => ({ elevenLabsCatalog: vi.fn(), speakElevenLabs: vi.fn() }));
vi.mock("../lib/nexusSpeech", () => ({ initializeSpeech: vi.fn(), speechAvailable: vi.fn(), speakLocal: vi.fn(), voiceDir: "", localVoices: [], localVoiceAvailable: vi.fn(), localSetupStatus: vi.fn() }));
vi.mock("../lib/openclawService", () => ({ startOpenclaw: vi.fn(), openclawReady: vi.fn(), openclawInstalled: vi.fn() }));
vi.mock("../lib/openclawProxy", () => ({ openclawProxy: (_req: any, _res: any, next: any) => next() }));
vi.mock("../lib/nexusWorkflows", () => ({ workflowSnapshot: m.snapshotFn, updateWorkflowJob: m.update, hydrateWorkflowJobs: vi.fn() }));
vi.mock("./geo", () => ({ executeGeoRun: m.execute }));
import router from "./nexus";
let server: Server, base: string;
const id = "b5aef254-c03c-4f32-82d7-b5325e6bc244";
beforeAll(async () => {
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.log = { error: vi.fn() } as any; next(); }, router);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}/nexus/conversations/${id}`;
});
beforeEach(() => {
  vi.clearAllMocks(); m.role = "analyst"; m.commitFail = false;
  m.row = { id, title: "Test", messages: [], updated_at: new Date() };
  m.snapshot = { target: "example.com", paidUse: "Metered" };
  m.snapshotFn.mockImplementation(async () => ({ snapshot: structuredClone(m.snapshot), preparedSkills: [], preparedSite: { id: 7, domain: "example.com" } }));
  m.execute.mockResolvedValue({ id: 91, status: "completed" });
  m.update.mockResolvedValue(undefined);
});
afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
const post = (path: string, body: any, headers = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
async function propose() {
  const response = await post("/workflows", { kind: "run_workflow", websiteId: 7, mode: "quick", provider: "claude" });
  expect(response.status).toBe(200);
  const body = await response.json() as { messages: { proposal: { id: string } }[] };
  return body.messages[0].proposal.id;
}
describe("NEXUS workflow explicit approval boundary", () => {
  it("proposes without running and only executes one approval", async () => {
    const actionId = await propose();
    expect(m.execute).not.toHaveBeenCalled();
    expect((await post(`/actions/${actionId}`, { decision: "approve" })).status).toBe(200);
    expect(m.execute).toHaveBeenCalledTimes(1);
    expect(m.execute.mock.calls[0][0]).toMatchObject({ confirmCost: true, confirmExternalSearchCost: false });
    expect((await post(`/actions/${actionId}`, { decision: "approve" })).status).toBe(409);
    expect(m.execute).toHaveBeenCalledTimes(1);
  });
  it("never executes rejection, changed scopes or expired cards", async () => {
    const rejected = await propose();
    await post(`/actions/${rejected}`, { decision: "reject" });
    expect(m.execute).not.toHaveBeenCalled();
    m.row.messages = [];
    const changed = await propose();
    m.snapshot.target = "different.example";
    const stale = await post(`/actions/${changed}`, { decision: "approve" });
    const body = await stale.json() as { messages: { proposal: { status: string } }[] };
    expect(body.messages[0].proposal.status).toBe("stale");
    m.row.messages = [];
    const expired = await propose();
    m.row.messages[0].proposal.expiresAt = "2000-01-01";
    await post(`/actions/${expired}`, { decision: "approve" });
    expect(m.execute).not.toHaveBeenCalled();
  });
  it("checks ownership, current role and strict decision body", async () => {
    const actionId = await propose();
    expect((await post(`/actions/${actionId}`, { decision: "approve" }, { "x-other-user": "true" })).status).toBe(404);
    expect((await post(`/actions/${actionId}`, { decision: "approve", provider: "gemini" })).status).toBe(400);
    m.role = "viewer";
    expect((await post(`/actions/${actionId}`, { decision: "approve" })).status).toBe(403);
    expect(m.execute).not.toHaveBeenCalled();
  });
  it("does not launch if recording approval fails", async () => {
    const actionId = await propose(); m.commitFail = true;
    expect((await post(`/actions/${actionId}`, { decision: "approve" })).status).toBe(502);
    expect(m.execute).not.toHaveBeenCalled();
  });
  it("persists provider failures without automatic retries", async () => {
    const actionId = await propose();
    m.execute.mockRejectedValue(new Error("Provider unavailable"));
    await post(`/actions/${actionId}`, { decision: "approve" });
    await vi.waitFor(() => expect(m.update).toHaveBeenCalledWith(id, actionId, { status: "failed", error: "Provider unavailable" }));
    expect(m.execute).toHaveBeenCalledTimes(1);
  });
});
