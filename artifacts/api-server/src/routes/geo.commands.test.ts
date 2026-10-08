import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { GEO_MODES } from "../lib/geoCatalog";
import geoBundle from "../lib/geoBundle.json";

const mocks = vi.hoisted(() => {
  const chain: any = {};
  for (const key of ["from", "where", "orderBy", "limit", "values"]) chain[key] = vi.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve);
  chain.returning = vi.fn(async () => [{ id: 91 }]);
  chain.set = vi.fn(() => chain);
  return {
    chain, generate: vi.fn(), hosted: vi.fn(), external: vi.fn(), local: vi.fn(),
    lock: { query: vi.fn(async () => ({ rows: [{ locked: true }] })), release: vi.fn() },
    site: { id: 7, domain: "portfolio.example", displayName: "Portfolio", strategyNotes: null },
  };
});
vi.mock("@workspace/db", () => ({
  db: {
    select: () => mocks.chain, insert: () => mocks.chain, update: () => mocks.chain,
    query: { websitesTable: { findFirst: async () => mocks.site } },
  },
  pool: { connect: async () => mocks.lock },
  nexusSkillsTable: {}, geoRunsTable: {}, websitesTable: {},
}));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAnalyst: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../lib/nexusSkills", () => ({
  ensureBundledSkills: vi.fn(), readSkillContent: vi.fn(), storeSkillContent: vi.fn(),
  deleteSkillContent: vi.fn(), skillKind: vi.fn(),
  assignedSkillInstructions: vi.fn(async () => ({ ids: [], content: "Toolkit methodology" })),
}));
vi.mock("../lib/geoModels", () => ({ generateGeoText: mocks.generate, executeHostedSkill: mocks.hosted }));
vi.mock("../lib/geoEvidence", () => ({ collectGeoEvidence: mocks.local, collectGeoExternalEvidence: mocks.external }));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../lib/geoToolkit", () => ({ toolkitSupport: vi.fn() }));
vi.mock("../lib/geoToolkitInputs", () => ({ collectToolkitInputs: vi.fn() }));
vi.mock("../lib/geoOutputs", () => ({ outputsFromExecution: vi.fn(), readGeoOutput: vi.fn(), deleteGeoOutput: vi.fn() }));
vi.mock("../lib/dataForSeo", () => ({ dataForSeoConfigured: () => true }));
vi.mock("../lib/geoSearch", () => ({ GEO_SEARCH_MODES: ["audit", "brands", "platforms"], GEO_SEARCH_LIMIT: 8, GEO_SEARCH_ESTIMATE_USD: 0.08 }));
import router, { executeGeoRun } from "./geo";
import { assignedSkillInstructions } from "../lib/nexusSkills";

let server: Server;
let base: string;
const localFetch = globalThis.fetch;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.userRole = "analyst";
    req.log = { error: vi.fn(), warn: vi.fn() } as any;
    next();
  }, router);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.generate.mockReset().mockResolvedValue("Mock report");
  mocks.hosted.mockResolvedValue({ outputs: [], report: "Mock PDF" });
  mocks.local.mockResolvedValue({ origin: "https://portfolio.example", fetchedAt: "2026-10-07T00:00:00Z", pages: [{ url: "https://evidence.example", schemas: [] }], limitations: [] });
  mocks.external.mockResolvedValue({ status: "not_requested" });
  mocks.chain.returning.mockImplementation(async () => [{ id: 91, ...mocks.chain.set.mock.lastCall?.[0] }]);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected provider network request"); }));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});
const post = (body: Record<string, unknown>) => localFetch(`${base}/geo/runs`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ websiteId: 7, mode: "quick", provider: "claude", confirmCost: true, ...body }),
});

describe("GEO command API dispatch (no provider or crawler network)", () => {
  it("runs NEXUS's frozen approved target and instructions, with real stage callbacks", async () => {
    const onCreated = vi.fn();
    const onStage = vi.fn();
    const saved = await executeGeoRun({ websiteId: 7, mode: "quick", provider: "claude", instructions: "", confirmCost: true, confirmExternalSearchCost: false },
      { userRole: "analyst", log: { error: vi.fn(), warn: vi.fn() } as any }, onCreated, {
        site: { id: 7, domain: "approved.example", displayName: "Approved", strategyNotes: "Frozen notes" },
        skills: [{ id: 3, kind: "instruction", name: "Approved guide", content: "Frozen methodology", assignments: [] } as any], onStage,
      });
    expect(saved.status).toBe("completed");
    expect(onCreated).toHaveBeenCalledWith(91);
    expect(mocks.local).toHaveBeenCalledWith(7, "approved.example");
    expect(mocks.generate.mock.calls[0][1]).toContain("Frozen methodology");
    expect(assignedSkillInstructions).not.toHaveBeenCalled();
    expect(onStage).toHaveBeenCalledWith("Generating report with claude");
  });
  it("does not call paid services when linking a job to its approval fails", async () => {
    const saved = await executeGeoRun({ websiteId: 7, mode: "quick", provider: "claude", instructions: "", confirmCost: true, confirmExternalSearchCost: false },
      { userRole: "analyst", log: { error: vi.fn(), warn: vi.fn() } as any },
      async () => { throw new Error("Could not persist job"); });
    expect(saved.status).toBe("failed");
    expect(mocks.local).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.hosted).not.toHaveBeenCalled();
  });
  it.each(GEO_MODES)("dispatches %s with the selected target and mode", async (mode) => {
    const response = await post({ mode });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ status: "completed" });
    expect(assignedSkillInstructions).toHaveBeenCalledWith("geo", mode);
    expect(mocks.local).toHaveBeenCalledWith(7, "portfolio.example");
    expect(mocks.external).toHaveBeenCalledWith("portfolio.example", "Portfolio", mode, false, expect.any(Function));
    expect(mocks.generate).toHaveBeenCalledTimes(mode === "audit" ? 6 : mode === "report-pdf" ? 0 : 1);
    if (mode === "report-pdf") {
      expect(mocks.hosted).toHaveBeenCalledTimes(1);
      expect(mocks.hosted).toHaveBeenCalledWith("generate_pdf_report.py", "", expect.any(Object), "", "scripts/generate_pdf_report.py");
    } else {
      expect(mocks.generate.mock.lastCall).toEqual(["claude", expect.stringContaining(`Mode: ${mode}. Site: portfolio.example.`)]);
      expect(mocks.hosted).not.toHaveBeenCalled();
    }
  });
  it("uses an external URL without looking up a portfolio target", async () => {
    expect((await post({ websiteId: undefined, targetUrl: "https://outside.example/path" })).status).toBe(201);
    expect(mocks.local).toHaveBeenCalledWith(null, "https://outside.example/path");
    expect(mocks.generate.mock.lastCall?.[1]).toContain("Site: https://outside.example/path.");
  });
  it.each(["audit", "brands", "platforms"])("passes separate search consent for %s", async (mode) => {
    expect((await post({ mode, confirmExternalSearchCost: true })).status).toBe(201);
    expect(mocks.external.mock.calls[0][3]).toBe(true);
  });
  it.each([
    { confirmCost: false }, { confirmCost: undefined },
    { mode: "quick", confirmExternalSearchCost: true },
  ])("rejects invalid cost consent before starting work: %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.local).not.toHaveBeenCalled();
    expect(mocks.external).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.chain.values).not.toHaveBeenCalled();
  });
  it("starts all five toolkit specialists in parallel and waits before synthesis", async () => {
    const specialists = geoBundle.filter((file) => file.path.startsWith("agents/") && file.path.endsWith(".md"));
    expect(specialists).toHaveLength(5);
    const resolve: Array<(report: string) => void> = [];
    mocks.generate.mockImplementation((_provider, prompt: string) => prompt.includes("SPECIALIST INSTRUCTIONS:")
      ? new Promise<string>((done) => resolve.push(done)) : Promise.resolve("Synthesis"));
    const response = post({ mode: "audit", provider: "gemini" });
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(5));
    specialists.forEach((file, index) => {
      expect(mocks.generate.mock.calls[index]).toEqual(["gemini", expect.stringContaining(file.content)]);
      expect(mocks.generate.mock.calls[index][1]).toContain("https://evidence.example");
    });
    resolve.slice(0, 4).forEach((done, index) => done(`Review ${index}`));
    await new Promise((done) => setTimeout(done, 0));
    expect(mocks.generate).toHaveBeenCalledTimes(5);
    resolve[4]("Review 4");
    expect((await response).status).toBe(201);
    expect(mocks.generate).toHaveBeenCalledTimes(6);
    const synthesis = mocks.generate.mock.lastCall?.[1];
    specialists.forEach((file, index) => {
      expect(synthesis).toContain(file.path);
      expect(synthesis).toContain(`Review ${index}`);
    });
    expect(mocks.lock.release).toHaveBeenCalledTimes(1);
  });
  it.each([0, 1, 2, 3, 4])("records specialist %i failure, skips synthesis and releases the lock", async (failure) => {
    let index = 0;
    mocks.generate.mockImplementation(async () => {
      if (index++ === failure) throw new Error(`Specialist ${failure} unavailable`);
      return "Successful specialist";
    });
    const response = await post({ mode: "audit" });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: 91, status: "failed", error: `Specialist ${failure} unavailable` });
    expect(mocks.generate).toHaveBeenCalledTimes(5);
    expect(mocks.chain.set).not.toHaveBeenCalledWith(expect.objectContaining({ status: "completed" }));
    expect(mocks.lock.query).toHaveBeenLastCalledWith(expect.stringContaining("pg_advisory_unlock"), ["7"]);
    expect(mocks.lock.release).toHaveBeenCalledTimes(1);
  });
});
