import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

const mock = vi.hoisted(() => ({
  query: vi.fn(), initialize: vi.fn(), catalog: vi.fn(), startOpenclaw: vi.fn(),
  available: vi.fn(), proxy: vi.fn(),
}));
vi.mock("@workspace/db", () => ({ pool: { query: mock.query } }));
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.headers["x-test-role"]) return res.sendStatus(401);
    req.userRole = req.headers["x-test-role"] as typeof req.userRole;
    req.userId = 42;
    return next();
  },
  requireAdmin: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.userRole !== "admin") return res.sendStatus(403);
    return next();
  },
}));
vi.mock("../lib/nexusSpeech", () => ({
  initializeSpeech: mock.initialize,
  speechAvailable: mock.available, speakLocal: vi.fn(), voiceDir: "/unused",
  localVoices: [{ id: "local", name: "Local" }], localVoiceAvailable: () => false,
  localSetupStatus: () => ({
    state: "running", completed: 0, total: 1, updatedAt: "2026-10-08T00:00:00Z",
    error: null, models: [{ id: "local", state: "downloading" }],
  }),
}));
vi.mock("../lib/nexusElevenLabs", () => ({ elevenLabsCatalog: mock.catalog, speakElevenLabs: vi.fn() }));
vi.mock("../lib/nexusSpeechUsage", () => ({
  speechUsage: vi.fn(), setSpeechQuota: vi.fn(), SpeechQuotaError: class extends Error {},
}));
vi.mock("../lib/nexusAgent", () => ({ runNexusAgent: vi.fn(), checkNexusRuntime: vi.fn(), NEXUS_MODEL: "test" }));
vi.mock("../lib/nexusLocal", () => ({ startLocalModel: vi.fn(), localAvailable: vi.fn() }));
vi.mock("../lib/nexusReadTools", () => ({ resolveReadTool: vi.fn(), runReadTool: vi.fn() }));
vi.mock("../lib/nexusGoogleAssistant", () => ({
  googleAssistantCommand: vi.fn(), runGoogleAssistant: vi.fn(), decideGoogleAssistant: vi.fn(),
  storeGoogleMessages: (messages: unknown) => messages, revealGoogleMessages: (messages: unknown) => messages,
  refreshGoogleChatProposals: vi.fn(),
}));
vi.mock("../lib/nexusWorkflows", () => ({
  workflowSnapshot: vi.fn(), updateWorkflowJob: vi.fn(), hydrateWorkflowJobs: vi.fn(),
}));
vi.mock("./geo", () => ({ executeGeoRun: vi.fn() }));
vi.mock("../lib/openclawService", () => ({
  startOpenclaw: mock.startOpenclaw, openclawReady: () => true, openclawInstalled: () => true,
}));
vi.mock("../lib/openclawProxy", () => ({
  openclawProxy: (req: express.Request, res: express.Response) => {
    mock.proxy(req.headers);
    res.json({ proxied: true });
  },
}));
import router from "./nexus";

describe("restored NEXUS route wiring", () => {
  let server: ReturnType<express.Express["listen"]>;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  beforeEach(() => {
    vi.clearAllMocks();
    mock.initialize.mockReturnValue(true);
    mock.available.mockReturnValue(false);
    mock.catalog.mockResolvedValue({ voices: [], models: [] });
  });
  const request = (path: string, role = "admin", options: RequestInit = {}) =>
    fetch(`${base}/nexus/${path}`, { ...options, headers: { "x-test-role": role, "Content-Type": "application/json", ...options.headers } });

  it("lists only the current user's conversations without requiring an id", async () => {
    mock.query.mockResolvedValue({ rows: [{ id: "one", title: "Saved", updated_at: new Date("2026-10-08") }] });
    const response = await request("conversations", "viewer");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: "one", title: "Saved", updatedAt: "2026-10-08T00:00:00.000Z" }]);
    expect(mock.query).toHaveBeenCalledWith(expect.stringContaining("WHERE user_id=$1"), [42]);
  });
  it("creates a new conversation owned by the authenticated user", async () => {
    mock.query.mockImplementation(async (_sql, [id, userId, title]) => ({
      rows: [{ id, user_id: userId, title, messages: [], updated_at: new Date("2026-10-08") }],
    }));
    const response = await request("conversations", "viewer", { method: "POST", body: JSON.stringify({ title: "My chat", userId: 999 }) });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ title: "New conversation", messages: [] });
    expect(mock.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO nexus_conversations"),
      [expect.stringMatching(/^[a-f0-9-]{36}$/), 42, "New conversation"]);
  });
  it.each([false, true])("includes local setup even when provider catalog fails: %s", async failed => {
    if (failed) mock.catalog.mockRejectedValue(new Error("Unavailable"));
    const response = await request("voices", "viewer");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      canRetryLocalSetup: false, localSetup: { state: "running" },
      elevenLabsError: failed ? "Unavailable" : null,
    });
  });
  it("registers retry with authentication, admin permission, and single-flight responses", async () => {
    expect((await request("voices/retry", "", { method: "POST" })).status).toBe(401);
    expect((await request("voices/retry", "viewer", { method: "POST" })).status).toBe(403);
    expect(mock.initialize).not.toHaveBeenCalled();
    const response = await request("voices/retry", "admin", { method: "POST" });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ state: "running" });
    mock.initialize.mockReturnValue(false);
    expect((await request("voices/retry", "admin", { method: "POST" })).status).toBe(409);
  });
  it("registers the model download and retains the not-ready response", async () => {
    expect((await request("speech-model", "")).status).toBe(401);
    const response = await request("speech-model", "viewer");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Local speech models are still preparing." });
  });
  it("restores OpenClaw routes without allowing non-admin access", async () => {
    expect(await (await request("openclaw-status", "viewer")).json()).toEqual({ ready: false, adminRequired: true });
    expect(mock.startOpenclaw).not.toHaveBeenCalled();
    expect((await request("openclaw-authorize", "viewer")).status).toBe(403);
    expect((await request("openclaw/test", "viewer")).status).toBe(403);
    expect((await request("openclaw-status?origin=invalid")).status).toBe(400);
    expect(await (await request("openclaw-status?origin=https://example.com")).json()).toMatchObject({ ready: true });
    expect(mock.startOpenclaw).toHaveBeenCalledWith("https://example.com");
    expect(await (await request("openclaw-authorize")).json()).toEqual({ identity: "42" });
    expect((await request("openclaw/test", "admin", { headers: { authorization: "test-only" } })).status).toBe(200);
    expect(mock.proxy).toHaveBeenCalledWith(expect.objectContaining({ "x-forwarded-user": "42" }));
    expect(mock.proxy.mock.calls[0][0].authorization).toBeUndefined();
  });
});
