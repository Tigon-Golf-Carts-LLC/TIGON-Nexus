import { pool, type PoolClient } from "@workspace/db";
import { signPayload, verifyPayload } from "./crypto";
import { GoogleToolError } from "./nexusGooglePolicy";
import { logger } from "./logger";

export const CHAT_BATCH_SIZE = 200;
export async function withChatOwner<T>(userId: number, fn: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(74629,$1::int) AS acquired", [userId]);
    if (!lock.rows[0].acquired) throw new GoogleToolError(409, "Another NEXUS request is in progress. Please retry.");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export async function chatRetentionDays(client: Pick<PoolClient, "query">, userId: number) {
  const result = await client.query("SELECT retention_days FROM nexus_chat_retention WHERE user_id=$1", [userId]);
  return result.rows[0]?.retention_days ?? 0;
}

export async function previewChatRetention(userId: number, days: number) {
  const before = new Date(Date.now() - days * 86400000).toISOString();
  const result = await pool.query("SELECT count(*)::int AS count FROM nexus_conversations WHERE user_id=$1 AND updated_at <= $2", [userId, before]);
  return { days, before, count: days ? result.rows[0].count : 0, batchSize: CHAT_BATCH_SIZE,
    token: signPayload({ purpose: "chat-retention", userId, days, expires: Date.now() + 10 * 60000 }) };
}

export async function confirmChatRetention(userId: number, token: string) {
  const preview = verifyPayload<{ purpose: string; userId: number; days: number; expires: number }>(token);
  if (!preview || preview.purpose !== "chat-retention" || preview.userId !== userId ||
      !Number.isFinite(preview.expires) || preview.expires < Date.now() || ![0,7,30,90].includes(preview.days))
    throw new GoogleToolError(400, "Preview expired or invalid. Review the setting again.");
  await withChatOwner(userId, client => client.query(`INSERT INTO nexus_chat_retention(user_id,retention_days) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET retention_days=EXCLUDED.retention_days`, [userId, preview.days]));
  return { days: preview.days };
}

// Only conversation copies are removed. Never touch the independent Google execution ledger.
export async function clearExpiredChats(client: PoolClient, userId: number, days: number, limit: number) {
  if (![7,30,90].includes(days)) return 0;
  const result = await client.query(`WITH batch AS (
    SELECT id FROM nexus_conversations WHERE user_id=$1 AND updated_at <= now() - $2 * interval '1 day'
    ORDER BY updated_at,id LIMIT $3 FOR UPDATE
  ) DELETE FROM nexus_conversations c USING batch WHERE c.id=batch.id AND c.user_id=$1 RETURNING c.id`,
  [userId, days, Math.min(CHAT_BATCH_SIZE, Math.max(0, limit))]);
  return result.rowCount ?? 0;
}

let running = false;
export async function cleanupChatHistory() {
  if (running) return;
  running = true;
  try {
    const { rows } = await pool.query(`SELECT c.user_id FROM nexus_conversations c JOIN nexus_chat_retention r ON r.user_id=c.user_id
      WHERE r.retention_days > 0 AND c.updated_at <= now() - r.retention_days * interval '1 day'
      ORDER BY c.updated_at,c.id LIMIT $1`, [CHAT_BATCH_SIZE]);
    let remaining = CHAT_BATCH_SIZE;
    for (const userId of new Set<number>(rows.map(r => r.user_id))) {
      if (!remaining) break;
      try {
        remaining -= await withChatOwner(userId, async client =>
          clearExpiredChats(client, userId, await chatRetentionDays(client, userId), remaining));
      } catch (error) {
        if (!(error instanceof GoogleToolError && error.status === 409)) logger.warn("Private chat retention cleanup failed for an owner");
      }
    }
  } finally { running = false; }
}
