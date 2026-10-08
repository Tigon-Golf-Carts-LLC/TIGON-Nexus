import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "@workspace/db";

const state = vi.hoisted(() => ({ schema: `speech_test_${Date.now()}` }));
vi.mock("@workspace/db", async importOriginal => {
  const actual = await importOriginal<typeof import("@workspace/db")>();
  async function connect() {
    const client = await actual.pool.connect();
    await client.query(`SET search_path TO "${state.schema}"`);
    const release = client.release.bind(client);
    // Destroy test connections so their search_path never reaches app traffic.
    client.release = () => release(true);
    return client;
  }
  return { pool: {
    connect,
    query: async (sql: string, values?: unknown[]) => {
      const client = await connect();
      try { return await client.query(sql, values); } finally { client.release(); }
    },
  } };
});
import { pool } from "@workspace/db";
import { reserveSpeech, finishSpeech, speechUsage, setSpeechQuota } from "./nexusSpeechUsage";

describe("durable speech quota (real PostgreSQL, isolated schema)", () => {
  let admin: PoolClient;
  beforeAll(async () => {
    const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
    admin = await actual.pool.connect();
    await admin.query(`CREATE SCHEMA "${state.schema}";
      CREATE TABLE "${state.schema}".nexus_speech_quota (LIKE public.nexus_speech_quota INCLUDING ALL);
      CREATE TABLE "${state.schema}".nexus_speech_usage (LIKE public.nexus_speech_usage INCLUDING ALL);
      CREATE TABLE "${state.schema}".audit_logs(actor_user_id integer,actor_email text,action text,entity_type text,entity_id text,summary text,metadata jsonb);`);
  });
  afterAll(async () => {
    await admin.query(`DROP SCHEMA "${state.schema}" CASCADE`);
    admin.release();
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE nexus_speech_quota,nexus_speech_usage,audit_logs");
  });
  it("defaults to disabled and persists blocked attempts", async () => {
    await expect(reserveSpeech("model", 1)).rejects.toThrow("monthly character limit");
    const data = await speechUsage(false);
    expect(data.usedCharacters).toBe(0);
    expect(data.recent[0].result).toBe("blocked");
    expect((await speechUsage(true)).warning).toBe("none");
  });
  it("warns administrators at 80%, updates one derived warning, and reaches the limit", async () => {
    await setSpeechQuota(100, 1, "test");
    await reserveSpeech("model", 79);
    expect((await speechUsage(true)).warning).toBe("none");
    const id = await reserveSpeech("model", 1);
    await finishSpeech(id, "failed", null);
    for (let i = 0; i < 3; i++) {
      const data = await speechUsage(true);
      expect(data.warning).toBe("approaching");
      expect(data.recent).toHaveLength(2);
    }
    expect((await speechUsage(false)).warning).toBe("none");
    await reserveSpeech("model", 20);
    expect((await speechUsage(true)).warning).toBe("reached");
    await expect(reserveSpeech("model", 1)).rejects.toThrow();
    expect((await speechUsage(true)).warning).toBe("reached");
    await setSpeechQuota(200, 1, "test");
    expect((await speechUsage(true)).warning).toBe("none");
    await setSpeechQuota(50, 1, "test");
    expect((await speechUsage(true)).warning).toBe("reached");
    await setSpeechQuota(0, 1, "test");
    expect((await speechUsage(true)).warning).toBe("none");
  });
  it("clears last month's warning without deleting usage history", async () => {
    await setSpeechQuota(100, 1, "test");
    const id = await reserveSpeech("model", 80);
    expect((await speechUsage(true)).warning).toBe("approaching");
    await pool.query("UPDATE nexus_speech_usage SET created_at='2020-01-01T00:00:00Z' WHERE id=$1", [id]);
    const data = await speechUsage(true);
    expect(data.warning).toBe("none");
    expect(data.recent).toHaveLength(1);
  });
  it("serializes concurrent requests without exceeding the budget", async () => {
    await setSpeechQuota(100, 1, "test");
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => reserveSpeech("model", 30)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(3);
    expect((await speechUsage(true)).usedCharacters).toBe(90);
  });
  it("retains failed/unknown requests and captures provider usage without text", async () => {
    await setSpeechQuota(10, 1, "test");
    const id = await reserveSpeech("model", 10);
    await finishSpeech(id, "failed", { "character-cost": 5 });
    await expect(reserveSpeech("model", 1)).rejects.toThrow();
    const data = await speechUsage(false);
    expect(data.usedCharacters).toBe(10);
    expect(data.recent.find((r: { id: string }) => r.id === id)?.providerUsage).toEqual({ "character-cost": 5 });
  });
  it("resets in a new UTC month without clearing history; lowered quotas block", async () => {
    await setSpeechQuota(10, 1, "test");
    const old = await reserveSpeech("model", 10);
    await pool.query("UPDATE nexus_speech_usage SET created_at='2020-01-01T00:00:00Z' WHERE id=$1", [old]);
    await reserveSpeech("model", 10);
    await setSpeechQuota(5, 1, "test");
    await expect(reserveSpeech("model", 1)).rejects.toThrow();
    const data = await speechUsage(true);
    expect(data.usedCharacters).toBe(10);
    expect(data.recent).toHaveLength(3);
  });
});
