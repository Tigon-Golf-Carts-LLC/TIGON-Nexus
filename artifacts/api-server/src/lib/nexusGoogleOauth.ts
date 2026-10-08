import { createHash, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { PoolClient } from "@workspace/db";
import { encrypt, decrypt, randomUrlToken, pkceChallengeS256 } from "./crypto";
import { googleCredentials, boundedFetch, withGoogleOwner } from "./nexusGoogleClient";
import { GoogleToolError } from "./nexusGooglePolicy";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const scopes = ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];

export async function startGoogleConnection(client: PoolClient, req: Request) {
  const creds = await googleCredentials();
  // Use the already-registered TIGON Google callback, never a caller-supplied redirect.
  const originHeader = req.get("origin");
  const host = req.get("x-forwarded-host") || req.get("host");
  const proto = req.get("x-forwarded-proto") || req.protocol;
  const origin = new URL(`${proto}://${host}`).origin;
  if (originHeader && originHeader !== origin) throw new GoogleToolError(403, "Start the connection from TIGON.");
  const redirectUri = `${origin}/api/connections/oauth/callback`;
  const state = `nexus.${randomUrlToken()}`;
  const verifier = randomUrlToken();
  await client.query("DELETE FROM nexus_google_oauth WHERE user_id=$1 OR expires_at < now()", [req.userId]);
  await client.query("INSERT INTO nexus_google_oauth(state_hash,user_id,verifier_encrypted,redirect_uri,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
    [hash(state), req.userId, encrypt(verifier), redirectUri]);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: creds.clientId, redirect_uri: redirectUri, response_type: "code",
    scope: scopes.join(" "), state, access_type: "offline", prompt: "consent select_account",
    code_challenge: pkceChallengeS256(verifier), code_challenge_method: "S256",
  }).toString();
  return { authUrl: url.href };
}
export async function completeGoogleConnection(req: Request, res: Response) {
  try {
    await withGoogleOwner(req.userId!, async client => {
      // A random single-use state bound to the currently signed-in TIGON user
      // prevents both login CSRF and another user consuming this authorization.
      const { rows } = await client.query(
        "DELETE FROM nexus_google_oauth WHERE state_hash=$1 AND user_id=$2 AND expires_at>now() RETURNING *",
        [hash(String(req.query.state)), req.userId]);
      const flow = rows[0];
      if (!flow || req.query.error || typeof req.query.code !== "string") throw new GoogleToolError(400, "Authorization was declined or expired.");
      const creds = await googleCredentials();
      const result = await boundedFetch("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret,
          code: req.query.code, code_verifier: decrypt(flow.verifier_encrypted),
          redirect_uri: flow.redirect_uri, grant_type: "authorization_code" }),
      });
      if (!result.ok) throw new GoogleToolError(400, "Google authorization failed.");
      const tokens = await result.json() as any;
      if (!tokens.access_token || !tokens.expires_in || !tokens.scope) throw new GoogleToolError(400, "Incomplete authorization.");
      const identity = await boundedFetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (!identity.ok) throw new GoogleToolError(400, "Google identity could not be verified.");
      const profile = await identity.json() as any;
      if (!profile.sub || !profile.email || profile.email_verified !== true) throw new GoogleToolError(400, "Google email must be verified.");
      // Reconnection gets a new generation; approvals for an older account can never run.
      // Do not reuse another account's refresh token if Google omits one.
      await client.query(`INSERT INTO nexus_google_accounts
        (user_id,generation,google_sub,account_email,access_token_encrypted,refresh_token_encrypted,expires_at,scopes,email_enabled,calendar_enabled)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(user_id) DO UPDATE SET
          generation=excluded.generation,google_sub=excluded.google_sub,account_email=excluded.account_email,
          access_token_encrypted=excluded.access_token_encrypted,refresh_token_encrypted=excluded.refresh_token_encrypted,
          expires_at=excluded.expires_at,scopes=excluded.scopes,
          email_enabled=nexus_google_accounts.email_enabled AND excluded.email_enabled,
          calendar_enabled=nexus_google_accounts.calendar_enabled AND excluded.calendar_enabled,
          calendar_id=CASE WHEN nexus_google_accounts.google_sub=excluded.google_sub THEN nexus_google_accounts.calendar_id ELSE 'primary' END`,
      [req.userId, randomUUID(), profile.sub, profile.email, encrypt(tokens.access_token),
        tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        new Date(Date.now() + Number(tokens.expires_in) * 1000), tokens.scope,
        String(tokens.scope).split(" ").includes("https://www.googleapis.com/auth/gmail.readonly"),
        String(tokens.scope).split(" ").includes("https://www.googleapis.com/auth/calendar.events") &&
          String(tokens.scope).split(" ").includes("https://www.googleapis.com/auth/calendar.calendarlist.readonly")]);
      await client.query("UPDATE nexus_google_proposals SET status='stale' WHERE user_id=$1 AND status='pending'", [req.userId]);
      req.log.info({ userId: req.userId }, "Personal Google account authorized");
    });
    res.redirect("/settings/nexus-google?google=connected");
  } catch (error) {
    req.log.warn({ userId: req.userId, status: error instanceof GoogleToolError ? error.status : 500 }, "Personal Google authorization failed");
    res.redirect("/settings/nexus-google?google=error");
  }
}
