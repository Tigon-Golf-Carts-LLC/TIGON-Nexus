/**
 * Simple in-memory per-user sliding-window rate limiter for MCP requests. The
 * MCP server is single-process, so an in-memory window is sufficient; it caps a
 * misbehaving client without a Redis dependency.
 */
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 60;

const hits = new Map<number, number[]>();

export function checkRateLimit(userId: number): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const windowStart = now - WINDOW_MS;

  const recent = (hits.get(userId) ?? []).filter((t) => t > windowStart);

  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = recent[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    hits.set(userId, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  hits.set(userId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}
