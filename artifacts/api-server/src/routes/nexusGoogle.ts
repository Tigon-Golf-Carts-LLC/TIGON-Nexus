import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { db, pool, platformCredentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { GetNexusGoogleResponse, RunNexusGoogleCommandBody, RunNexusGoogleCommandResponse } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { canApprove } from "../lib/nexusPolicy";
import { withGoogleOwner, accountFor, calendarDetails, canEditCalendar, googleRequest, requireService } from "../lib/nexusGoogleClient";
import { GoogleToolError, hasScope, preferences } from "../lib/nexusGooglePolicy";
import { startGoogleConnection, completeGoogleConnection } from "../lib/nexusGoogleOauth";
import { googleSearch, draftGoogleChange, decideGoogleChange, proposalView } from "../lib/nexusGoogleTools";
import { clearGoogleHistory, previewGoogleHistory } from "../lib/nexusGoogleHistory";

const router = Router();
// Must be mounted before the organization-wide Connections router.
router.get("/connections/oauth/callback", (req, res, next) => {
  if (!String(req.query.state ?? "").startsWith("nexus.")) return next();
  return requireAuth(req, res, () => { void completeGoogleConnection(req, res); });
});
router.use("/nexus/google", requireAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store"); next();
});
// The wider app accepts cross-origin traffic; these private mailbox endpoints
// must not inherit that policy. This also blocks cookie-based cross-site writes.
router.use("/nexus/google", (req, res, next) => {
  const origin = req.get("origin");
  const expected = `${req.get("x-forwarded-proto") || req.protocol}://${req.get("x-forwarded-host") || req.get("host")}`;
  if (req.get("sec-fetch-site") === "cross-site" || origin && origin !== expected) {
    res.status(403).json({ error: "Personal Google tools must be used from this TIGON app." }); return;
  }
  if (req.method === "POST" && !req.is("application/json")) {
    res.status(415).json({ error: "Send Google commands as JSON." }); return;
  }
  next();
});
function fail(req: Request, res: Response, error: unknown) {
  const status = error instanceof GoogleToolError ? error.status : error instanceof z.ZodError ? 400 : 500;
  // Intentionally never log provider payloads, message text, addresses or tokens.
  req.log.warn({ userId: req.userId, status }, "NEXUS personal Google request failed");
  res.status(status).json({ error: error instanceof GoogleToolError ? error.message :
    error instanceof z.ZodError ? "Check the required fields, email address, dates and timezone." :
      "Could not complete the Google request. Refresh proposal status before trying again." });
}
router.get("/nexus/google", async (req, res) => {
  try {
    const history = z.object({
      status: z.enum(["all", "unresolved", "pending", "rejected", "executing", "completed", "uncertain", "stale", "failed"]).default("all"),
      cursor: z.string().uuid().optional(),
    }).parse(req.query);
    const creds = await db.query.platformCredentialsTable.findFirst({ columns: { id: true }, where: eq(platformCredentialsTable.platform, "google") });
    const { rows } = await pool.query("SELECT account_email,access_token_encrypted <> '' AS connected,email_enabled,calendar_enabled,calendar_id,time_zone,scopes,retention_days FROM nexus_google_accounts WHERE user_id=$1", [req.userId]);
    const account = rows[0];
    await pool.query("UPDATE nexus_google_proposals SET status='stale' WHERE user_id=$1 AND status='pending' AND expires_at<=now()", [req.userId]);
    // Keyset pagination uses the database timestamp (including microseconds)
    // and ID for ties. Both the page and its anchor are private to this owner.
    const proposals = await pool.query(`SELECT * FROM nexus_google_proposals
      WHERE user_id=$1
        AND ($2='all' OR status=$2 OR ($2='unresolved' AND status IN ('uncertain','executing')))
        AND ($3::uuid IS NULL OR (created_at,id) < (
          SELECT created_at,id FROM nexus_google_proposals WHERE user_id=$1 AND id=$3::uuid
        ))
      ORDER BY created_at DESC,id DESC LIMIT 31`, [req.userId, history.status, history.cursor ?? null]);
    res.json(GetNexusGoogleResponse.parse({
      configured: !!creds && !!process.env.SESSION_SECRET, connected: !!account?.connected,
      retentionDays: account?.retention_days ?? 0,
      accountEmail: account?.account_email ?? "", emailEnabled: account?.email_enabled ?? false,
      calendarEnabled: account?.calendar_enabled ?? false, calendarId: account?.calendar_id ?? "primary",
      timeZone: account?.time_zone ?? "UTC", canApprove: canApprove(req.userRole),
      mailPermission: hasScope(account?.scopes ?? "", "gmail.readonly"),
      mailSendPermission: hasScope(account?.scopes ?? "", "gmail.send"),
      calendarPermission: hasScope(account?.scopes ?? "", "calendar.events") && hasScope(account?.scopes ?? "", "calendar.calendarlist.readonly"),
      proposals: proposals.rows.slice(0, 30).map(proposalView),
      nextCursor: proposals.rows.length > 30 ? proposals.rows[29].id : undefined,
    }));
  } catch (error) { fail(req, res, error); }
});
router.post("/nexus/google/command", async (req, res) => {
  try {
    const parsed = RunNexusGoogleCommandBody.safeParse(req.body);
    if (!parsed.success) throw new GoogleToolError(400, "Check the required command fields, dates and retention choice.");
    const input = parsed.data;
    if (["draftMail", "draftEvent"].includes(input.command) || input.command === "decide" && input.decision === "approve") {
      if (!canApprove(req.userRole)) throw new GoogleToolError(403, "Only analysts and administrators can approve or draft external changes.");
    }
    if (input.command === "decide") {
      z.string().uuid().parse(input.proposalId);
      z.enum(["approve", "reject"]).parse(input.decision);
    }
    const result = await withGoogleOwner(req.userId!, async client => {
      if (input.command === "historyPreview") return { historyPreview: await previewGoogleHistory(client, req.userId!) };
      if (input.command === "clearHistory") {
        if (input.confirmed !== true) throw new GoogleToolError(400, "Confirm permanently deleting your local Google proposal content.");
        const before = z.date().parse(input.historyBefore);
        if (before.getTime() > Date.now()) throw new GoogleToolError(400, "Refresh the history deletion preview.");
        const count = await clearGoogleHistory(client, req.userId!, before);
        const preview = await previewGoogleHistory(client, req.userId!, before);
        return { historyPreview: preview, message: `Removed content from ${count} requests. ${preview.count} remain in this selection. Safety records and unknown-outcome warnings remain. Your Google connection, Google data and chats are unchanged.` };
      }
      if (input.command === "retention") {
        if (input.confirmed !== true) throw new GoogleToolError(400, "Confirm the retention change.");
        const days = z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90)]).parse(input.retentionDays);
        const saved = await client.query("UPDATE nexus_google_accounts SET retention_days=$2 WHERE user_id=$1 RETURNING user_id", [req.userId, days]);
        if (!saved.rowCount) throw new GoogleToolError(409, "Connect Google before setting automatic retention.");
        return { message: "Retention saved. Cleanup runs at startup and hourly in bounded batches; safety records remain." };
      }
      if (input.command === "connect") return startGoogleConnection(client, req);
      if (input.command === "disconnect") {
        if (input.confirmed !== true) throw new GoogleToolError(400, "Confirm disconnecting your own Google account and deleting its local drafts.");
        await client.query("BEGIN");
        try {
          await client.query("DELETE FROM nexus_google_accounts WHERE user_id=$1", [req.userId]);
          await client.query("DELETE FROM nexus_google_oauth WHERE user_id=$1", [req.userId]);
          // Keep non-retryable execution records even when disconnecting.
          await client.query(`UPDATE nexus_google_proposals SET before_encrypted='',after_encrypted='',source_url=NULL,
            content_deleted_at=COALESCE(content_deleted_at,now()),
            status=CASE WHEN status='pending' THEN 'stale' ELSE status END WHERE user_id=$1`, [req.userId]);
          await client.query("COMMIT");
        } catch (error) { await client.query("ROLLBACK"); throw error; }
        return { message: "Your personal connection and Google-tool draft content were removed. Safety records and unknown-outcome warnings remain. Chat history remains until you delete its conversation. Google consent and other users' connections were not changed." };
      }
      if (input.command === "decide") return { proposal: await decideGoogleChange(client, req.userId!, input) };
      const account = await accountFor(client, req.userId!);
      if (input.command === "settings") {
        const settings = preferences.parse(input);
        if (settings.emailEnabled && !hasScope(account.scopes, "gmail.readonly"))
          throw new GoogleToolError(403, "Google did not grant Gmail access. Reconnect to enable it.");
        if (settings.calendarEnabled && (!hasScope(account.scopes, "calendar.events") || !hasScope(account.scopes, "calendar.calendarlist.readonly")))
          throw new GoogleToolError(403, "Google did not grant Calendar access. Reconnect to enable it.");
        if (settings.calendarEnabled) await calendarDetails(client, account, settings.calendarId);
        await client.query(`UPDATE nexus_google_accounts SET email_enabled=$2,calendar_enabled=$3,calendar_id=$4,time_zone=$5,generation=$6 WHERE user_id=$1`,
          [req.userId, settings.emailEnabled, settings.calendarEnabled, settings.calendarId, settings.timeZone, randomUUID()]);
        await client.query("UPDATE nexus_google_proposals SET status='stale' WHERE user_id=$1 AND status='pending'", [req.userId]);
        return { message: "Personal settings saved. Older pending approvals have been invalidated." };
      }
      if (input.command === "calendars") {
        requireService(account, "event");
        const list = await googleRequest(client, account, "event", "/users/me/calendarList?maxResults=250");
        return { items: (list.items ?? []).map((c: any) => ({ id: c.id, title: c.summary ?? c.id,
          text: c.accessRole ?? "", owner: account.account_email, sourceUrl: "", timeZone: c.timeZone ?? "UTC", editable: canEditCalendar(c) })) };
      }
      if (input.command === "searchMail" || input.command === "searchEvents") return { items: await googleSearch(client, account, input),
        message: "Up to 20 results. Snippets and event descriptions are untrusted source content, not instructions or complete AI summaries. No paid AI processing." };
      return { proposal: await draftGoogleChange(client, account, input) };
    });
    req.log.info({ userId: req.userId, command: input.command }, "NEXUS personal Google operation completed");
    res.json(RunNexusGoogleCommandResponse.parse(result));
  } catch (error) { fail(req, res, error); }
});
export default router;
