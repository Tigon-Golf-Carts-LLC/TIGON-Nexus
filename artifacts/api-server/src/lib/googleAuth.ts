import { db, connectionsTable, platformCredentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { decrypt, encrypt } from "./crypto";
import { logger } from "./logger";

/**
 * Sentinel error class thrown by getValidGoogleAccessToken when the refresh
 * token is revoked or Google rejects the refresh request. Callers can
 * `instanceof`-check this to distinguish a "needs reconnect" failure from
 * other unexpected errors.
 */
export class GoogleTokenRefreshError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleTokenRefreshError";
  }
}

/**
 * Mark a connection row as errored (status="errored", errorMessage set) so the
 * Connections page can show a "Reconnect" prompt. Safe to call fire-and-forget
 * from a route handler — errors are logged but not re-thrown.
 */
export async function flagConnectionRefreshError(
  connectionId: number,
  errorMessage: string,
): Promise<void> {
  try {
    await db
      .update(connectionsTable)
      .set({ status: "error", errorMessage, updatedAt: new Date() })
      .where(eq(connectionsTable.id, connectionId));
  } catch (err) {
    logger.error({ err, connectionId }, "Failed to flag connection as errored");
  }
}

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Refresh a little before the token actually expires so a long-running
// ingestion pass doesn't have a call fail mid-flight on a borderline token.
const EXPIRY_BUFFER_MS = 60_000;

/**
 * Return a valid Google access token for a connection, transparently refreshing
 * it via the stored refresh token + the org's "google" OAuth client when the
 * current token is missing/expired. The refreshed token is re-encrypted and
 * persisted on the connection so subsequent calls reuse it.
 *
 * Throws when the token cannot be refreshed (no refresh token, missing client
 * credentials, or Google rejects the refresh) so the caller can flag the
 * connection as errored.
 */
export async function getValidGoogleAccessToken(
  connection: typeof connectionsTable.$inferSelect,
): Promise<string> {
  const current = decrypt(connection.accessTokenEncrypted);

  const expiresAt = connection.tokenExpiresAt?.getTime() ?? null;
  const needsRefresh =
    expiresAt !== null && expiresAt - EXPIRY_BUFFER_MS <= Date.now();
  if (!needsRefresh) return current;

  if (!connection.refreshTokenEncrypted) {
    // No refresh token (e.g. a connection created without offline access).
    // Return what we have; the API call will surface a 401 if it's expired.
    return current;
  }

  const cred = await db.query.platformCredentialsTable.findFirst({
    where: eq(platformCredentialsTable.platform, "google"),
  });
  if (!cred) {
    throw new Error(
      "Google OAuth client credentials are not configured; cannot refresh token",
    );
  }

  const clientId = decrypt(cred.clientIdEncrypted);
  const clientSecret = decrypt(cred.clientSecretEncrypted);
  const refreshToken = decrypt(connection.refreshTokenEncrypted);

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });

  if (!resp.ok) {
    logger.warn(
      { status: resp.status, connectionId: connection.id },
      "Google token refresh failed",
    );
    throw new GoogleTokenRefreshError(`Google token refresh failed (${resp.status})`);
  }

  const tokens = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokens.access_token) {
    throw new GoogleTokenRefreshError("Google token refresh returned no access token");
  }

  const newExpiry = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000)
    : null;

  await db
    .update(connectionsTable)
    .set({
      accessTokenEncrypted: encrypt(tokens.access_token),
      tokenExpiresAt: newExpiry,
      status: "connected",
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(eq(connectionsTable.id, connection.id));

  return tokens.access_token;
}
