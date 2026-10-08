import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "@workspace/db";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { build } from "esbuild";

const state = vi.hoisted(() => ({ schema: `speech_test_${Date.now()}` }));
const { proxy } = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class { proxy = proxy; },
}));
vi.mock("@workspace/db", async importOriginal => {
  const actual = await importOriginal<typeof import("@workspace/db")>();
  async function connect() {
    const client = await actual.pool.connect();
    await client.query(`SET search_path TO "${state.schema}", pg_catalog`);
    await client.query("SELECT set_config('application_name',$1,false)", [state.schema]);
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
import { speakElevenLabs } from "./nexusElevenLabs";

const LOCK = 74630;

// Observe PostgreSQL's actual wait queue rather than relying on sleep ordering.
async function waitForLockWaiters(count: number) {
  await vi.waitFor(async () => {
    const result = await pool.query(`SELECT count(*)::int AS count
      FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
      WHERE l.locktype='advisory' AND NOT l.granted AND l.objid=$1
        AND a.application_name=$2`, [LOCK, state.schema]);
    expect(result.rows[0].count).toBe(count);
  }, { timeout: 5000, interval: 20 });
}

async function holdQuotaLock() {
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
  return client;
}

// A fresh OS process executes the real service with its own pool. Only the DB
// adapter is replaced, to constrain every connection to the disposable schema.
async function restartWorker(action: "reserve" | "retry") {
  const require = createRequire(import.meta.url);
  const dbRequire = createRequire(require.resolve("@workspace/db"));
  const bundled = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { reserveSpeech, speechUsage, SpeechQuotaError } from "./nexusSpeechUsage";
        if (process.argv[1] === "reserve") {
          console.log(JSON.stringify({ id: await reserveSpeech("model", 7) }));
        } else {
          let blocked = false;
          try { await reserveSpeech("model", 4); }
          catch (error) { if (!(error instanceof SpeechQuotaError)) throw error; blocked = true; }
          console.log(JSON.stringify({ blocked, usage: await speechUsage(false) }));
        }
        // Simulate losing the process with an unfinished, committed reservation.
        process.exit(0);
      `,
    },
    bundle: true, write: false, platform: "node", format: "esm",
    plugins: [{
      name: "isolated-speech-db",
      setup(builder) {
        builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "speech-test" }));
        builder.onLoad({ filter: /.*/, namespace: "speech-test" }, () => ({
          contents: `
            import pg from ${JSON.stringify(dbRequire.resolve("pg"))};
            export const pool = new pg.Pool({
              connectionString: process.env.DATABASE_URL,
              options: ${JSON.stringify(`-c search_path=${state.schema},pg_catalog`)},
            });
          `,
        }));
        builder.onResolve({ filter: /\/pg\/lib\/index\.js$/ }, args => ({ path: args.path, external: true }));
      },
    }],
  });
  const result = await promisify(execFile)(process.execPath,
    ["--input-type=module", "-e", bundled.outputFiles[0].text, action],
    { timeout: 15000 });
  return JSON.parse(result.stdout);
}

describe("durable speech quota (real PostgreSQL, isolated schema)", () => {
  let admin: PoolClient;
  beforeAll(async () => {
    const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
    admin = await actual.pool.connect();
    await admin.query(`CREATE SCHEMA "${state.schema}";
      -- Self-contained fixtures mirror lib/db/src/schema/nexus.ts; the test
      -- must not require application migrations or modify public tables.
      CREATE TABLE "${state.schema}".nexus_speech_quota (
        provider text PRIMARY KEY, monthly_characters integer NOT NULL DEFAULT 0);
      CREATE TABLE "${state.schema}".nexus_speech_usage (
        id uuid PRIMARY KEY, provider text NOT NULL, model text NOT NULL,
        requested_characters integer NOT NULL, counted_characters integer NOT NULL,
        result text NOT NULL, provider_usage jsonb, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE "${state.schema}".audit_logs(actor_user_id integer,actor_email text,action text,entity_type text,entity_id text,summary text,metadata jsonb);
      CREATE TABLE "${state.schema}".test_clock(at timestamptz NOT NULL);
      CREATE FUNCTION "${state.schema}".clock_timestamp() RETURNS timestamptz
        LANGUAGE sql VOLATILE AS $$
          SELECT coalesce((SELECT at FROM "${state.schema}".test_clock), pg_catalog.clock_timestamp())
        $$;`);
  });
  afterAll(async () => {
    if (admin) {
      try { await admin.query(`DROP SCHEMA IF EXISTS "${state.schema}" CASCADE`); }
      finally { admin.release(); }
    }
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE nexus_speech_quota,nexus_speech_usage,audit_logs,test_clock");
    proxy.mockReset().mockImplementation(async (_provider, path, options) => {
      if (path === "/v1/voices") return Response.json({ voices: [{ voice_id: "voice", name: "Test" }] });
      if (path === "/v1/models") return Response.json([{ model_id: "model", name: "Test", can_do_text_to_speech: true }]);
      expect(options.method).toBe("POST");
      const characters = Array.from(JSON.parse(options.body).text).length;
      // A separate connection must see committed coverage BEFORE paid dispatch.
      const pending = await pool.query(`SELECT counted_characters FROM nexus_speech_usage WHERE result='pending'`);
      expect(pending.rows.some(row => row.counted_characters === characters)).toBe(true);
      return new Response("audio", { headers: { "content-type": "audio/mpeg" } });
    });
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
  it("recovers pending reservations across real process exits without refunding or replaying them", async () => {
    await setSpeechQuota(10, 1, "test");
    const { id } = await restartWorker("reserve");
    const restarted = await restartWorker("retry");
    expect(restarted.blocked).toBe(true);
    expect(restarted.usage.usedCharacters).toBe(7);
    expect(restarted.usage.recent).toEqual(expect.arrayContaining([
      expect.objectContaining({ id, result: "pending", requestedCharacters: 7 }),
      expect.objectContaining({ result: "blocked", requestedCharacters: 4 }),
    ]));
    await expect(speakElevenLabs("four", "voice", "model")).rejects.toThrow("monthly character limit");
    expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(0);
    await speakElevenLabs("abc", "voice", "model");
    expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(1);
    await finishSpeech(id, "failed", null);
    expect((await speechUsage(false)).usedCharacters).toBe(10);
    await expect(reserveSpeech("model", 1)).rejects.toThrow("monthly character limit");
  });

  it.each([
    { first: "edit", quota: 5, allowed: false },
    { first: "edit", quota: 0, allowed: false },
    { first: "edit", quota: 20, allowed: true },
    { first: "reservation", quota: 5, allowed: true },
  ])("serializes $first first with a concurrent quota edit to $quota", async ({ first, quota, allowed }) => {
    await setSpeechQuota(10, 1, "test");
    await reserveSpeech("model", 6);
    // Warm catalog before queueing: only DB lock order is under test.
    const { elevenLabsCatalog } = await import("./nexusElevenLabs");
    await elevenLabsCatalog();
    const blocker = await holdQuotaLock();
    const pending: Promise<PromiseSettledResult<unknown>[]>[] = [];
    // The raised-quota request exceeds the OLD limit, proving it observes
    // the committed edit rather than merely fitting either quota.
    const text = quota === 20 ? "12345678" : "four";
    const edit = () => Promise.allSettled([setSpeechQuota(quota, 1, "test")]);
    const speak = () => Promise.allSettled([speakElevenLabs(text, "voice", "model")]);
    try {
      pending.push(first === "edit" ? edit() : speak());
      await waitForLockWaiters(1);
      pending.push(first === "edit" ? speak() : edit());
      await waitForLockWaiters(2);
      expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(0);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.all(pending);
    }
    const outcomes = (await Promise.all(pending)).flat();
    const speech = outcomes[first === "edit" ? 1 : 0];
    expect(outcomes[first === "edit" ? 0 : 1].status).toBe("fulfilled");
    expect(speech.status).toBe(allowed ? "fulfilled" : "rejected");
    if (speech.status === "rejected") expect(speech.reason.message).toContain("monthly character limit");
    expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(allowed ? 1 : 0);
    expect(await speechUsage(true)).toMatchObject({
      monthlyCharacters: quota, usedCharacters: allowed ? 6 + text.length : 6,
    });
    const audit = await pool.query("SELECT metadata FROM audit_logs WHERE action='nexus.speech_quota'");
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows).toContainEqual({ metadata: { monthlyCharacters: quota } });
    await expect(reserveSpeech("model", quota + 1)).rejects.toThrow("monthly character limit");
  });

  it("charges a waiter to the UTC month after lock acquisition and preserves old pending history", async () => {
    await pool.query("INSERT INTO test_clock VALUES ('2099-01-31T23:59:59.999Z')");
    await setSpeechQuota(10, 1, "test");
    const old = await reserveSpeech("model", 10);
    expect(await speechUsage(false)).toMatchObject({ month: "2099-01", usedCharacters: 10 });
    const blocker = await holdQuotaLock();
    const pending = Promise.allSettled([speakElevenLabs("0123456789", "voice", "model")]);
    try {
      await waitForLockWaiters(1);
      expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(0);
      await pool.query("UPDATE test_clock SET at='2099-02-01T00:00:00.001Z'");
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending;
    }
    expect((await pending)[0].status).toBe("fulfilled");
    expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(1);
    const data = await speechUsage(false);
    expect(data).toMatchObject({ month: "2099-02", usedCharacters: 10, monthlyCharacters: 10 });
    expect(data.recent).toHaveLength(2);
    expect(data.recent).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: old, result: "pending", createdAt: new Date("2099-01-31T23:59:59.999Z") }),
      expect.objectContaining({ result: "success", createdAt: new Date("2099-02-01T00:00:00.001Z") }),
    ]));
    await finishSpeech(old, "failed", null);
    expect((await speechUsage(false)).usedCharacters).toBe(10);
    await expect(speakElevenLabs("x", "voice", "model")).rejects.toThrow("monthly character limit");
    expect(proxy.mock.calls.filter(call => call[2].method === "POST")).toHaveLength(1);
    const history = await pool.query("SELECT sum(counted_characters)::int AS total FROM nexus_speech_usage");
    expect(history.rows[0].total).toBe(20);
  });
});
