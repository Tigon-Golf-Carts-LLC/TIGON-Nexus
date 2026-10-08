import { pool, type PoolClient } from "@workspace/db";
import { withGoogleOwner } from "./nexusGoogleClient";
import { GoogleToolError } from "./nexusGooglePolicy";
import { logger } from "./logger";

export const HISTORY_BATCH_SIZE = 200;

// Call under the same per-owner lock as approvals, including across replicas.
// Redaction retains the id/status even for unknown states; nothing becomes retryable.
export async function clearGoogleHistory(client: PoolClient, userId: number, before: Date, limit = HISTORY_BATCH_SIZE) {
  const result = await client.query(`WITH batch AS (
    SELECT id FROM nexus_google_proposals
    WHERE user_id=$1 AND created_at <= $2 AND content_deleted_at IS NULL
    ORDER BY created_at, id LIMIT $3
  )
  UPDATE nexus_google_proposals p SET before_encrypted='',after_encrypted='',source_url=NULL,
    content_deleted_at=now(),status=CASE WHEN p.status='pending' THEN 'stale' ELSE p.status END
  FROM batch WHERE p.id=batch.id AND p.user_id=$1 RETURNING p.id`,
  [userId, before, limit]);
  return result.rowCount ?? 0;
}

export async function previewGoogleHistory(client: PoolClient, userId: number, before = new Date()) {
  const { rows } = await client.query(`SELECT count(*)::int AS count,
    count(*) FILTER (WHERE status IN ('executing','uncertain'))::int AS unknown_count
    FROM nexus_google_proposals WHERE user_id=$1 AND created_at <= $2 AND content_deleted_at IS NULL`, [userId, before]);
  return { before: before.toISOString(), count: rows[0].count, unknownCount: rows[0].unknown_count };
}

let running = false;
export async function cleanupGoogleHistory() {
  if (running) return;
  running = true;
  try {
    // Oldest eligible records first; at most 200 candidate rows/owners per tick.
    // No token access, provider calls, message decryption or content logging.
    const { rows } = await pool.query(`SELECT p.user_id
      FROM nexus_google_proposals p JOIN nexus_google_accounts a ON a.user_id=p.user_id
      WHERE a.retention_days > 0 AND p.content_deleted_at IS NULL
        AND p.created_at <= now() - a.retention_days * interval '1 day'
      ORDER BY p.created_at, p.id LIMIT $1`, [HISTORY_BATCH_SIZE]);
    let remaining = HISTORY_BATCH_SIZE;
    for (const userId of new Set<number>(rows.map(r => r.user_id))) {
      if (!remaining) break;
      try {
        remaining -= await withGoogleOwner(userId, async client => {
          // Re-read under the owner lock so disabling/changing retention wins.
          const { rows: accounts } = await client.query("SELECT retention_days FROM nexus_google_accounts WHERE user_id=$1", [userId]);
          const days = accounts[0]?.retention_days;
          if (!days || days < 0) return 0;
          return clearGoogleHistory(client, userId, new Date(Date.now() - days * 86400000), remaining);
        });
      } catch (error) {
        if (!(error instanceof GoogleToolError && error.status === 409))
          logger.warn("Personal Google retention cleanup failed for an owner");
      }
    }
  } finally { running = false; }
}
