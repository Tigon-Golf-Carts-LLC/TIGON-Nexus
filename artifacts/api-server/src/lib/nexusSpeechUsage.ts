import { randomUUID } from "node:crypto";
import { pool, type PoolClient } from "@workspace/db";

// One database lock coordinates reservations AND quota edits across replicas.
const LOCK = 74630;
const MONTH = "date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";
export class SpeechQuotaError extends Error {}

async function locked<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function reserveSpeech(model: string, characters: number) {
  const reservation = await locked(async client => {
    // Capture after taking the lock, not at BEGIN: a waiter may cross UTC midnight.
    const clock = await client.query("SELECT clock_timestamp() AS at");
    const at = clock.rows[0].at;
    const quota = await client.query("SELECT monthly_characters FROM nexus_speech_quota WHERE provider='elevenlabs'");
    const usage = await client.query(`SELECT coalesce(sum(counted_characters),0)::float8 AS used FROM nexus_speech_usage
      WHERE created_at >= (date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`, [at]);
    const allowed = Number(usage.rows[0].used) + characters <= (quota.rows[0]?.monthly_characters ?? 0);
    const id = randomUUID();
    await client.query(`INSERT INTO nexus_speech_usage(id,provider,model,requested_characters,counted_characters,result,created_at)
      VALUES($1,'elevenlabs',$2,$3,$4,$5,$6)`, [id, model, characters, allowed ? characters : 0, allowed ? "pending" : "blocked", at]);
    return { id, allowed };
  });
  if (!reservation.allowed) throw new SpeechQuotaError("ElevenLabs monthly character limit reached or not configured. Ask an administrator to update the voice quota. No paid request was sent.");
  return reservation.id;
}

export async function finishSpeech(id: string, result: "success" | "failed", usage: Record<string, number> | null) {
  // Never release a reservation: even a network error may have been billed.
  await pool.query("UPDATE nexus_speech_usage SET result=$2,provider_usage=$3::jsonb WHERE id=$1", [id, result, usage === null ? null : JSON.stringify(usage)]);
}

export async function speechUsage(canManage: boolean) {
  const summary = await pool.query(`SELECT
    to_char(${MONTH} AT TIME ZONE 'UTC','YYYY-MM') AS month,
    coalesce((SELECT monthly_characters FROM nexus_speech_quota WHERE provider='elevenlabs'),0) AS "monthlyCharacters",
    (SELECT coalesce(sum(counted_characters),0)::float8 FROM nexus_speech_usage WHERE created_at >= ${MONTH}) AS "usedCharacters"`);
  const recent = await pool.query(`SELECT id, provider, model, requested_characters AS "requestedCharacters",
    result, provider_usage AS "providerUsage", created_at AS "createdAt"
    FROM nexus_speech_usage ORDER BY created_at DESC, id DESC LIMIT 50`);
  const { monthlyCharacters, usedCharacters } = summary.rows[0];
  // Derived state, not a notification write: polling/reloads cannot create duplicate alerts.
  // A disabled quota is explained separately and must not produce a 0/0 warning.
  const warning = !canManage || monthlyCharacters <= 0 ? "none"
    : usedCharacters >= monthlyCharacters ? "reached"
    : usedCharacters >= monthlyCharacters * 0.8 ? "approaching" : "none";
  return { ...summary.rows[0], canManage, warning, recent: recent.rows };
}

export async function setSpeechQuota(monthlyCharacters: number, userId: number, email: string) {
  await locked(async client => {
    await client.query(`INSERT INTO nexus_speech_quota(provider,monthly_characters) VALUES('elevenlabs',$1)
      ON CONFLICT(provider) DO UPDATE SET monthly_characters=excluded.monthly_characters`, [monthlyCharacters]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,actor_email,action,entity_type,entity_id,summary,metadata)
      VALUES($1,$2,'nexus.speech_quota','speech_quota','elevenlabs','Updated ElevenLabs monthly character limit',$3::jsonb)`,
    [userId, email, JSON.stringify({ monthlyCharacters })]);
  });
}
