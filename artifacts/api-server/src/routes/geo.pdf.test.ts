import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";

const m = vi.hoisted(() => {
  const run: any = { id: 91 };
  const chain: any = {};
  for (const method of ["from", "where", "orderBy", "limit"]) chain[method] = vi.fn(() => chain);
  chain.values = vi.fn((value) => { Object.assign(run, value); return chain; });
  chain.set = vi.fn((value) => { Object.assign(run, value); return chain; });
  chain.returning = vi.fn(async () => [{ ...run }]);
  chain.then = (resolve: any) => Promise.resolve([{ ...run }]).then(resolve);
  return { run, chain, hosted: vi.fn(), text: vi.fn(), deleteOutput: vi.fn(),
    query: vi.fn(async () => ({ rows: [{ locked: true }] })), release: vi.fn() };
});
vi.mock("@workspace/db", () => ({
  db: { select: () => m.chain, insert: () => m.chain, update: () => m.chain,
    query: { geoRunsTable: { findFirst: async () => ({ ...m.run }) } } },
  nexusSkillsTable: {}, websitesTable: {}, geoRunsTable: { id: "id" },
  pool: { connect: async () => ({ query: m.query, release: m.release }) },
}));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.userRole = "analyst"; next(); },
  requireAnalyst: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../lib/nexusSkills", () => ({
  ensureBundledSkills: vi.fn(), readSkillContent: vi.fn(), storeSkillContent: vi.fn(),
  deleteSkillContent: vi.fn(), skillKind: vi.fn(),
  assignedSkillInstructions: async () => ({ ids: [], content: "" }),
}));
vi.mock("../lib/geoModels", () => ({ executeHostedSkill: m.hosted, generateGeoText: m.text }));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../lib/geoOutputs", () => ({
  deleteGeoOutput: m.deleteOutput,
  outputsFromExecution: (value: any) => value?.outputs ?? [],
  readGeoOutput: async () => Buffer.from("%PDF-fixture"),
}));
vi.mock("../lib/geoEvidence", () => ({
  collectGeoEvidence: async () => ({
    origin: "https://example.com", fetchedAt: "2026-10-07T00:00:00.000Z",
    pages: [{ url: "https://example.com", title: "Example", schemas: [] }], limitations: [],
  }),
  collectGeoExternalEvidence: async () => ({ checks: [] }),
}));
vi.mock("../lib/dataForSeo", () => ({ dataForSeoConfigured: () => false }));
import router from "./geo";
let server: Server, base: string;
beforeEach(async () => {
  vi.clearAllMocks();
  for (const key of Object.keys(m.run)) delete m.run[key];
  m.run.id = 91;
  m.hosted.mockResolvedValue({ report: "Executed", commands: [], outputs: [{ id: "pdf", name: "GEO-REPORT.pdf", size: 100, storagePath: "/private/geo-outputs/pdf" }] });
  if (!server) {
    const app = express();
    app.use(express.json(), (req: any, _res, next) => { req.log = { error: vi.fn(), warn: vi.fn() }; next(); }, router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  }
});
afterAll(() => server?.close());
const run = () => fetch(`${base}/geo/runs`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ mode: "report-pdf", provider: "openai", targetUrl: "https://example.com", confirmCost: true }),
});
describe("GEO button PDF run and history", () => {
  it("uses hosted execution, stores outputs in the run, and downloads from persisted history", async () => {
    const response = await run();
    expect(response.status).toBe(201);
    const saved = await response.json() as { status: string; provider: string; execution: { outputs: { name: string }[] } };
    expect(saved.status).toBe("completed");
    expect(saved.provider).toBe("claude");
    expect(saved.execution.outputs[0].name).toBe("GEO-REPORT.pdf");
    expect(m.hosted).toHaveBeenCalledWith("generate_pdf_report.py", "", expect.objectContaining({ pages: [expect.objectContaining({ available: true })] }), "", "scripts/generate_pdf_report.py");
    expect(m.text).not.toHaveBeenCalled();
    const download = await fetch(`${base}/geo/outputs/91/pdf`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("GEO-REPORT.pdf");
    expect(await download.text()).toBe("%PDF-fixture");
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("persists explicit unavailable failures instead of leaving a running history row", async () => {
    m.hosted.mockRejectedValue(new Error("Hosted execution unavailable: credential rejected"));
    const saved = await (await run()).json() as { completedAt: string };
    expect(saved).toMatchObject({ id: 91, status: "failed", error: "Hosted execution unavailable: credential rejected", provider: "claude" });
    expect(saved.completedAt).toBeTruthy();
    expect(m.text).not.toHaveBeenCalled();
    expect((await fetch(`${base}/geo/outputs/91/pdf`)).status).toBe(404);
    expect(m.release).toHaveBeenCalledOnce();
  });
});
