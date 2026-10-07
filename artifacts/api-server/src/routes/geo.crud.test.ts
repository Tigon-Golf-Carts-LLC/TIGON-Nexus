import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import express from "express";
import type { Server } from "node:http";

const mocks = vi.hoisted(() => {
  const row = { id: 7, name: "Test", filename: "test.md", kind: "instruction", enabled: true, deleted: false, assignments: [], storagePath: "/test" };
  const chain: any = {};
  for (const key of ["from", "where", "orderBy", "set", "values"]) chain[key] = vi.fn(() => chain);
  chain.returning = vi.fn(async () => [row]);
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve([row]).then(resolve);
  return {
    row, chain,
    db: { select: vi.fn(() => chain), insert: vi.fn(() => chain), update: vi.fn(() => chain), query: { nexusSkillsTable: { findFirst: vi.fn(async () => row) } } },
  };
});
vi.mock("@workspace/db", () => ({ db: mocks.db, nexusSkillsTable: { id: "id", deleted: "deleted" }, geoRunsTable: {}, websitesTable: {} }));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAnalyst: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../lib/nexusSkills", () => ({
  ensureBundledSkills: vi.fn(), readSkillContent: vi.fn(async () => "hello"),
  storeSkillContent: vi.fn(async () => "/test"), deleteSkillContent: vi.fn(),
  skillKind: vi.fn(() => "instruction"), assignedSkillInstructions: vi.fn(),
}));
vi.mock("../lib/geoModels", () => ({ generateGeoText: vi.fn(), executeHostedSkill: vi.fn() }));
vi.mock("../lib/auditLog", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../lib/geoToolkit", () => ({ toolkitSupport: vi.fn() }));
vi.mock("../lib/geoToolkitInputs", () => ({ collectToolkitInputs: vi.fn() }));
vi.mock("../lib/geoOutputs", () => ({ outputsFromExecution: vi.fn(), readGeoOutput: vi.fn(), deleteGeoOutput: vi.fn() }));
vi.mock("../lib/geoEvidence", () => ({ collectGeoEvidence: vi.fn(), collectGeoExternalEvidence: vi.fn() }));
vi.mock("../lib/dataForSeo", () => ({ dataForSeoConfigured: vi.fn(() => false) }));
vi.mock("../lib/geoSearch", () => ({ GEO_SEARCH_ESTIMATE_USD: 0, GEO_SEARCH_LIMIT: 0, GEO_SEARCH_MODES: [] }));

import router from "./geo";
let server: Server;
let base: string;
beforeEach(async () => {
  vi.clearAllMocks();
  if (!server) {
    const app = express();
    app.use(express.json(), router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  }
});
afterAll(() => server?.close());
describe("GEO skills CRUD never substitutes deletion for reading or editing", () => {
  it("reads a skill without mutating it", async () => {
    expect((await fetch(`${base}/skills/7`)).status).toBe(200);
    expect(mocks.db.select).toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });
  it("uploads by inserting, not updating or deleting", async () => {
    const response = await fetch(`${base}/skills`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Test", filename: "test.md", content: "hello", assignments: [] }) });
    expect(response.status).toBe(201);
    expect(mocks.db.insert).toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });
  it("edits only requested fields", async () => {
    const response = await fetch(`${base}/skills/7`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Renamed", assignments: [{ program: "geo", section: "quick" }] }) });
    expect(response.status).toBe(200);
    expect(mocks.chain.set).toHaveBeenCalledWith({ name: "Renamed", assignments: [{ program: "geo", section: "quick" }] });
    expect(mocks.chain.set).not.toHaveBeenCalledWith(expect.objectContaining({ deleted: true }));
  });
  it("deletes only through the delete route", async () => {
    expect((await fetch(`${base}/skills/7`, { method: "DELETE" })).status).toBe(204);
    expect(mocks.chain.set).toHaveBeenCalledWith({ deleted: true, enabled: false });
  });
});
