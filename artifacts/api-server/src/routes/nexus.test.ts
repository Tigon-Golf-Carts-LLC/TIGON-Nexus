import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
vi.mock("./geo", () => ({ executeGeoRun: vi.fn() }));

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  initialize: vi.fn(() => true),
  setup: { state: "ready", completed: 0, total: 0, updatedAt: "2026-10-08T00:00:00Z", error: null, models: [] },
}));
vi.mock("@workspace/db", () => ({ pool: { query: mocks.query } }));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!req.headers["x-test-role"]) return res.sendStatus(401);
    req.userRole = req.headers["x-test-role"]; req.userId = 7; next();
  },
  requireAdmin: (req: any, res: any, next: any) => req.userRole === "admin" ? next() : res.sendStatus(403),
}));
vi.mock("../lib/nexusSpeechUsage", () => ({ speechUsage: vi.fn(), setSpeechQuota: vi.fn(), SpeechQuotaError: class extends Error {} }));
vi.mock("../lib/nexusAgent", () => ({ runNexusAgent: vi.fn(), checkNexusRuntime: vi.fn(), NEXUS_MODEL: "test" }));
vi.mock("../lib/nexusLocal", () => ({ startLocalModel: vi.fn(), localAvailable: vi.fn() }));
vi.mock("../lib/nexusSpeech", () => ({
  initializeSpeech: mocks.initialize, speechAvailable: () => false, speakLocal: vi.fn(),
  voiceDir: "/tmp", localVoices: [], localVoiceAvailable: () => false, localSetupStatus: () => mocks.setup,
}));
vi.mock("../lib/nexusElevenLabs", () => ({
  elevenLabsCatalog: async () => ({ voices: [], models: [] }), speakElevenLabs: vi.fn(),
}));
vi.mock("../lib/openclawService", () => ({
  startOpenclaw: vi.fn(), openclawReady: () => false, openclawInstalled: () => false,
}));
vi.mock("../lib/openclawProxy", () => ({ openclawProxy: (_req: any, res: any) => res.sendStatus(204) }));
import router from "./nexus";

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), router);
  await new Promise<void>((resolve, reject) => { server = app.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
beforeEach(() => { mocks.query.mockReset(); mocks.initialize.mockClear().mockReturnValue(true); });
function request(path: string, role = "admin", method = "GET", body?: unknown) {
  return fetch(`${base}/nexus${path}`, {
    method, headers: { ...(role ? { "x-test-role": role } : {}), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
it("keeps usage authenticated and exposes local setup in the voice catalog", async () => {
  expect((await request("/speech-usage", "")).status).toBe(401);
  const response = await request("/voices");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ localSetup: mocks.setup, canRetryLocalSetup: true });
});
it("authorizes retries and respects single-flight response codes", async () => {
  expect((await request("/voices/retry", "viewer", "POST")).status).toBe(403);
  expect(mocks.initialize).not.toHaveBeenCalled();
  expect((await request("/voices/retry", "admin", "POST")).status).toBe(202);
  mocks.initialize.mockReturnValue(false);
  expect((await request("/voices/retry", "admin", "POST")).status).toBe(409);
});
it("preserves OpenClaw authorization, status, proxy, and speech-model endpoints", async () => {
  expect((await request("/openclaw-status")).status).toBe(200);
  expect((await request("/openclaw-authorize", "viewer")).status).toBe(403);
  expect((await request("/openclaw-authorize")).status).toBe(200);
  expect((await request("/openclaw", "viewer")).status).toBe(403);
  expect((await request("/openclaw")).status).toBe(204);
  expect((await request("/speech-model")).status).toBe(503);
});
it("lists and creates conversations without a path id", async () => {
  mocks.query.mockResolvedValueOnce({ rows: [] });
  expect((await request("/conversations")).status).toBe(200);
  expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("WHERE user_id=$1 ORDER BY"), [7]);
  mocks.query.mockResolvedValueOnce({ rows: [{ id: "new", title: "Test", messages: [], updated_at: new Date() }] });
  expect((await request("/conversations", "admin", "POST", { title: "Test" })).status).toBe(201);
  expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("INSERT INTO nexus_conversations"), [expect.any(String), 7, "New conversation"]);
});
