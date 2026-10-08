import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
const mocks = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn(), url: vi.fn(), role: "analyst" }));
vi.mock("@workspace/db", () => ({ pool: { query: mocks.query, connect: async () => ({ query: mocks.query, release: () => {} }) } }));
vi.mock("../lib/salesAnalysis", () => ({ executeSalesRun: mocks.execute }));
vi.mock("../lib/salesEvidence", () => ({ salesUrl: mocks.url }));
vi.mock("../lib/salesPdf", () => ({ renderSalesPdf: vi.fn() }));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: unknown, next: () => void) => { req.userId = 7; next(); },
  requireAnalyst: (_req: unknown, res: any, next: () => void) => mocks.role === "analyst" ? next() : res.status(403).json({ error: "Forbidden" }),
}));
import router from "./sales";
let server: Server, base: string;
const id = "72051edc-442e-4198-bace-d4fd5aad5819";
const input = { id, mode: "quick", provider: "claude", target: "Example", context: "", url: "https://example.com", confirmPaid: true };
const saved = { ...input, user_id: 7, website_id: null, status: "running", progress: "Starting", report: null, error: null, created_at: new Date(), evidence: [] };
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use(router);
  server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  vi.stubEnv("AI_INTEGRATIONS_ANTHROPIC_BASE_URL", "http://provider.invalid");
});
afterAll(async () => { vi.unstubAllEnvs(); await new Promise<void>(resolve => server.close(() => resolve())); });
beforeEach(() => {
  vi.clearAllMocks(); mocks.role = "analyst";
  mocks.url.mockResolvedValue(input.url);
  mocks.query.mockImplementation(async (sql: string) => ({
    rows: sql.includes("FILTER") ? [{ active: 0, own: 0, recent: 0 }] : sql.startsWith("INSERT") ? [saved] : [],
    rowCount: 0,
  }));
});
const post = (body = input) => fetch(`${base}/sales/runs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
it("requires fresh explicit paid confirmation", async () => {
  expect((await post({ ...input, confirmPaid: false })).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("prevents viewers from starting paid sales jobs", async () => {
  mocks.role = "viewer";
  expect((await post()).status).toBe(403);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("rejects unsafe URLs before any model work", async () => {
  mocks.url.mockRejectedValue(new Error("private"));
  expect((await post()).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("starts a persisted run once and returns accepted", async () => {
  expect((await post()).status).toBe(202);
  expect(mocks.execute).toHaveBeenCalledExactlyOnceWith(id);
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("pg_advisory_xact_lock"))).toBe(true);
});
it("does not run the model again on an idempotent retry", async () => {
  mocks.query.mockResolvedValue({ rows: [saved], rowCount: 1 });
  expect((await post()).status).toBe(202);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("requires ownership when loading reports", async () => {
  expect((await fetch(`${base}/sales/runs/${id}`)).status).toBe(404);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("user_id=$2"), [id, 7]);
});
it("blocks starts at the per-user concurrent limit", async () => {
  mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("FILTER") ? [{ active: 1, own: 1, recent: 1 }] : [] }));
  expect((await post()).status).toBe(429);
  expect(mocks.execute).not.toHaveBeenCalled();
});
