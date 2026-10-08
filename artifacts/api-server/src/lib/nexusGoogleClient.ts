import { db, pool, platformCredentialsTable, type PoolClient } from "@workspace/db";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { decrypt, encrypt } from "./crypto";
import { GoogleToolError, hasScope } from "./nexusGooglePolicy";

export type GoogleAccount = {
  user_id: number; generation: string; google_sub: string; account_email: string;
  access_token_encrypted: string; refresh_token_encrypted: string | null;
  expires_at: Date; scopes: string; email_enabled: boolean; calendar_enabled: boolean;
  calendar_id: string; time_zone: string;
};
export async function googleCredentials() {
  const row = await db.query.platformCredentialsTable.findFirst({ where: eq(platformCredentialsTable.platform, "google") });
  if (!row) throw new GoogleToolError(503, "An administrator must configure the Google OAuth app in Platform Credentials first.");
  if (!process.env.SESSION_SECRET) throw new GoogleToolError(503, "Secure credential storage is not configured.");
  return { clientId: decrypt(row.clientIdEncrypted), clientSecret: decrypt(row.clientSecretEncrypted) };
}
// Session-level lock spans committed approval claims AND external calls. All mutations,
// token refreshes and disconnects for an owner use this lock across server replicas.
export async function withGoogleOwner<T>(userId: number, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let locked = false;
  try {
    const result = await client.query("SELECT pg_try_advisory_lock(74631, $1::int) AS acquired", [userId]);
    locked = result.rows[0].acquired;
    if (!locked) throw new GoogleToolError(409, "Another Google request is in progress. Please wait.");
    return await fn(client);
  } finally {
    let releaseError = false;
    if (locked) {
      try { await client.query("SELECT pg_advisory_unlock(74631, $1::int)", [userId]); }
      catch { releaseError = true; }
    }
    client.release(releaseError);
  }
}
export async function accountFor(client: PoolClient, userId: number) {
  const { rows } = await client.query<GoogleAccount>("SELECT * FROM nexus_google_accounts WHERE user_id=$1", [userId]);
  if (!rows[0]?.access_token_encrypted) throw new GoogleToolError(409, "Connect your own Google account in NEXUS Google settings first.");
  return rows[0];
}
export async function boundedFetch(url: string, init: RequestInit = {}) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(15000), redirect: "error" }); }
  catch { throw new GoogleToolError(502, "Google did not respond. If this was an approved write, check Google before taking further action."); }
}
async function token(client: PoolClient, account: GoogleAccount) {
  if (account.expires_at.getTime() > Date.now() + 60000) return decrypt(account.access_token_encrypted);
  if (!account.refresh_token_encrypted) throw new GoogleToolError(409, "Your Google authorization expired. Reconnect in settings.");
  const creds = await googleCredentials();
  const response = await boundedFetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret,
      refresh_token: decrypt(account.refresh_token_encrypted), grant_type: "refresh_token" }),
  });
  if (!response.ok) {
    if (response.status === 400 || response.status === 401)
      await client.query("UPDATE nexus_google_accounts SET access_token_encrypted='' WHERE user_id=$1", [account.user_id]);
    throw new GoogleToolError(409, "Google authorization could not be refreshed. Reconnect your account.");
  }
  const result = await response.json() as { access_token?: string; expires_in?: number };
  if (!result.access_token || !result.expires_in) throw new GoogleToolError(502, "Google returned incomplete authorization.");
  account.access_token_encrypted = encrypt(result.access_token);
  account.expires_at = new Date(Date.now() + result.expires_in * 1000);
  await client.query("UPDATE nexus_google_accounts SET access_token_encrypted=$2,expires_at=$3 WHERE user_id=$1 AND generation=$4",
    [account.user_id, account.access_token_encrypted, account.expires_at, account.generation]);
  return result.access_token;
}
export function requireService(account: GoogleAccount, service: "mail" | "event", write = false) {
  const enabled = service === "mail" ? account.email_enabled : account.calendar_enabled;
  const required = service === "mail" ? (write ? "gmail.send" : "gmail.readonly") : "calendar.events";
  if (!enabled) throw new GoogleToolError(403, `Enable ${service === "mail" ? "email" : "calendar"} access in your NEXUS Google settings.`);
  if (!hasScope(account.scopes, required)) throw new GoogleToolError(403, "Google did not grant the needed permission. Reconnect and review the requested permissions.");
}
export async function googleRequest(client: PoolClient, account: GoogleAccount, service: "mail" | "event", path: string, init: RequestInit = {}) {
  const accessToken = await token(client, account);
  const base = service === "mail" ? "https://gmail.googleapis.com/gmail/v1/users/me" : "https://www.googleapis.com/calendar/v3";
  const response = await boundedFetch(`${base}${path}`, { ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", ...init.headers } });
  if (!response.ok) {
    if (response.status === 401) await client.query("UPDATE nexus_google_accounts SET access_token_encrypted='' WHERE user_id=$1", [account.user_id]);
    if (response.status === 412) throw new GoogleToolError(409, "This event changed in Google. Create a new proposal after searching again.");
    if (response.status === 401 || response.status === 403)
      throw new GoogleToolError(403, "Google denied this request. Check account permissions and reconnect if needed.");
    if (response.status === 404) throw new GoogleToolError(404, "The selected Google record is no longer available.");
    throw new GoogleToolError(502, "Google could not complete the request. Check the recorded proposal status before retrying.");
  }
  return response.status === 204 ? {} : z.record(z.string(), z.any()).parse(await response.json());
}
export async function calendarDetails(client: PoolClient, account: GoogleAccount, id = account.calendar_id) {
  return googleRequest(client, account, "event", `/users/me/calendarList/${encodeURIComponent(id)}`);
}
export function canEditCalendar(calendar: any) {
  return ["owner", "writer"].includes(calendar.accessRole);
}
