import crypto from "crypto";
import type { Request } from "express";

/** Access token lifetime (seconds). */
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
/** Refresh token lifetime (seconds). */
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
/** Authorization code lifetime (seconds). */
export const AUTH_CODE_TTL_SECONDS = 60 * 5; // 5 minutes

/** The single scope this MCP server grants — read-only access. */
export const MCP_SCOPE = "mcp:read";

/** Generate a cryptographically-random opaque token (URL-safe). */
export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** Generate a public client identifier for Dynamic Client Registration. */
export function generateClientId(): string {
  return `mcp_${crypto.randomBytes(16).toString("hex")}`;
}

/**
 * SHA-256 hash a token for storage. The plaintext token is never persisted, so
 * a database leak cannot be used to mint API requests.
 */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify a PKCE code_verifier against the stored challenge. Only S256 and plain
 * are supported; S256 is required by OAuth 2.1 and what we advertise.
 */
export function verifyPkce(verifier: string, challenge: string, method: string): boolean {
  if (method === "S256") {
    const hash = crypto.createHash("sha256").update(verifier).digest("base64url");
    return timingSafeEqualStr(hash, challenge);
  }
  if (method === "plain") {
    return timingSafeEqualStr(verifier, challenge);
  }
  return false;
}

/**
 * Validate a client-supplied redirect URI against OAuth security policy.
 * Only absolute http(s) URIs are allowed; http is restricted to loopback hosts
 * so dangerous schemes (javascript:, data:) and open hosts can't be registered.
 */
export function isValidRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  }
  return false;
}

/**
 * Resolve the externally-visible base URL (scheme + host) from the request,
 * honoring the reverse-proxy forwarding headers used in this environment.
 */
export function getBaseUrl(req: Request): string {
  const host = req.get("x-forwarded-host") || req.get("host") || "localhost";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  return `${proto}://${host}`;
}
