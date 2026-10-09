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

export async function chatRetentionHealth(userId: number) {
  // One owner-scoped snapshot; never select conversation content or titles.
  const { rows } = await pool.query(`SELECT r.*,
    (SELECT count(*)::int FROM nexus_conversations c WHERE c.user_id=r.user_id
      AND r.retention_days > 0 AND c.updated_at <= now() - r.retention_days * interval '1 day') AS eligible_count,
    now() - GREATEST(r.policy_since, COALESCE(r.last_success_at,r.policy_since)) > interval '2 hours' AS delayed
    FROM nexus_chat_retention r WHERE r.user_id=$1`, [userId]);
  const row = rows[0];
  const days = row?.retention_days ?? 0;
  const status = !days ? "off" : row.last_outcome === "failed" ? "failed"
    : row.delayed ? "delayed" : row.last_outcome === "skipped" ? "skipped"
    : !row.last_success_at || row.last_success_at < row.policy_since ? "pending"
    : row.eligible_count > 0 ? "backlog" : "healthy";
  return { days, health: { status, eligibleCount: row?.eligible_count ?? 0,
    lastSuccessAt: row?.last_success_at ?? null, lastAttemptAt: row?.last_attempt_at ?? null } };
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
    ON CONFLICT(user_id) DO UPDATE SET retention_days=EXCLUDED.retention_days,
    policy_since=now(),last_outcome=NULL`, [userId, preview.days]));
  return chatRetentionHealth(userId);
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

// Each server has its own overlap guard; PostgreSQL coordinates different servers.
export function createChatHistoryCleanup() {
let running = false;
return async function cleanupChatHistory() {
  if (running) return;
  running = true;
  try {
    const { rows } = await pool.query(`SELECT user_id FROM nexus_chat_retention
      WHERE retention_days > 0 ORDER BY last_success_at NULLS FIRST,user_id`);
    let remaining = CHAT_BATCH_SIZE;
    for (const userId of new Set<number>(rows.map(r => r.user_id))) {
      if (!remaining) break;
      // Preserve PostgreSQL's full timestamp precision (JS Date loses microseconds).
      let observed: { policy_since: string; last_attempt_at: string | null; last_success_at: string | null } | undefined;
      try {
        const snapshot = await pool.query(`SELECT policy_since::text,
          last_attempt_at::text,last_success_at::text FROM nexus_chat_retention WHERE user_id=$1`, [userId]);
        observed = snapshot.rows[0];
        if (!observed) continue;
        remaining -= await withChatOwner(userId, async client => {
          const days = await chatRetentionDays(client, userId);
          if (!days) return 0;
          const deleted = await clearExpiredChats(client, userId, days, remaining);
          // Success and deletion commit together; a rollback cannot look successful.
          await client.query(`UPDATE nexus_chat_retention SET last_success_at=clock_timestamp(),
            last_attempt_at=clock_timestamp(),last_outcome='success' WHERE user_id=$1`, [userId]);
          return deleted;
        });
      } catch (error) {
        const outcome = error instanceof GoogleToolError && error.status === 409 ? "skipped" : "failed";
        if (outcome === "failed") logger.warn("Private chat retention cleanup failed for an owner");
        if (!observed) continue;
        // Do not attach errors: database errors can contain private row contents.
        // A late failure/skip must not replace a newer result or policy. PostgreSQL
        // rechecks these predicates after any concurrent row update commits.
        await pool.query(`UPDATE nexus_chat_retention SET last_attempt_at=now(),last_outcome=$2
          WHERE user_id=$1 AND retention_days > 0 AND policy_since=$3::timestamptz
          AND last_attempt_at IS NOT DISTINCT FROM $4::timestamptz
          AND last_success_at IS NOT DISTINCT FROM $5::timestamptz`,
        [userId, outcome, observed.policy_since, observed.last_attempt_at, observed.last_success_at])
          .catch(() => logger.warn("Private chat cleanup health could not be recorded"));
      }
    }
  } finally { running = false; }
};
}

export const cleanupChatHistory = createChatHistoryCleanup();
