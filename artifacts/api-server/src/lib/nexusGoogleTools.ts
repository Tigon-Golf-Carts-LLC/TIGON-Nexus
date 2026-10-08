import { randomUUID } from "node:crypto";
import { z } from "zod/v4";
import type { PoolClient } from "@workspace/db";
import type { NexusGoogleInput, NexusGoogleItem, NexusGoogleProposal } from "@workspace/api-zod";
import { encrypt, decrypt } from "./crypto";
import { accountFor, calendarDetails, canEditCalendar, googleRequest, requireService, type GoogleAccount } from "./nexusGoogleClient";
import { eventDraft, eventSearch, mailDraft, mimeMessage, googleLink, GoogleToolError } from "./nexusGooglePolicy";

export function proposalView(row: any): NexusGoogleProposal {
  return {
    id: row.id, kind: row.kind, status: row.status,
    before: row.content_deleted_at ? {} : JSON.parse(decrypt(row.before_encrypted)),
    after: row.content_deleted_at ? {} : JSON.parse(decrypt(row.after_encrypted)),
    ...(row.content_deleted_at ? { contentDeletedAt: row.content_deleted_at.toISOString() } : {}),
    createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString(),
    ...(row.source_url ? { sourceUrl: row.source_url } : {}),
  };
}
export async function googleSearch(client: PoolClient, account: GoogleAccount, input: NexusGoogleInput): Promise<NexusGoogleItem[]> {
  if (input.command === "searchMail") {
    requireService(account, "mail");
    const q = input.q?.trim();
    if (!q) throw new GoogleToolError(400, "Enter a scoped Gmail search, such as newer_than:7d from:someone@example.com.");
    const list = await googleRequest(client, account, "mail", `/messages?${new URLSearchParams({ q, maxResults: "20", includeSpamTrash: "false" })}`);
    const items: NexusGoogleItem[] = [];
    for (const { id } of list.messages ?? []) {
      const message = await googleRequest(client, account, "mail", `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`);
      const header = (name: string) => message.payload?.headers?.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
      items.push({ id: message.id, title: header("Subject"), owner: header("From"),
        text: String(message.snippet ?? ""), sourceUrl: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account.account_email)}#all/${encodeURIComponent(message.threadId)}` });
    }
    return items;
  }
  requireService(account, "event");
  const query = eventSearch.parse(input);
  const calendar = await calendarDetails(client, account);
  const list = await googleRequest(client, account, "event", `/calendars/${encodeURIComponent(account.calendar_id)}/events?${new URLSearchParams({
    q: query.q, timeMin: query.timeMin, timeMax: query.timeMax, maxResults: "20",
    singleEvents: "true", orderBy: "startTime", timeZone: account.time_zone,
  })}`);
  return (list.items ?? []).map((e: any) => ({
    id: e.id, title: e.summary ?? "", text: e.description ?? "",
    location: e.location ?? "",
    owner: e.organizer?.email ?? account.account_email, sourceUrl: googleLink(e.htmlLink),
    start: e.start?.dateTime ?? e.start?.date ?? "", end: e.end?.dateTime ?? e.end?.date ?? "",
    timeZone: e.start?.timeZone ?? calendar.timeZone ?? account.time_zone,
    editable: canEditCalendar(calendar) && !e.recurringEventId && !e.recurrence && !!e.start?.dateTime && e.status !== "cancelled" && !e.locked,
  }));
}
function eventSnapshot(e: any) {
  return { eventId: e.id, etag: e.etag, title: e.summary ?? "", description: e.description ?? "",
    location: e.location ?? "", start: e.start, end: e.end,
    organizer: e.organizer?.email ?? "", attendees: (e.attendees ?? []).map((a: any) => a.email),
    sourceUrl: googleLink(e.htmlLink) };
}
export async function draftGoogleChange(client: PoolClient, account: GoogleAccount, input: NexusGoogleInput) {
  const kind = input.command === "draftMail" ? "mail" : "event";
  requireService(account, kind, true);
  let before: Record<string, unknown> = {};
  let after: Record<string, unknown>;
  if (kind === "mail") {
    const draft = mailDraft.parse(input);
    after = { ...draft, from: account.account_email };
  } else {
    const draft = eventDraft.parse(input);
    const calendar = await calendarDetails(client, account);
    if (!canEditCalendar(calendar)) throw new GoogleToolError(403, "Your Google account cannot edit this calendar.");
    if (draft.eventId) {
      const current = await googleRequest(client, account, "event", `/calendars/${encodeURIComponent(account.calendar_id)}/events/${encodeURIComponent(draft.eventId)}`);
      if (current.recurringEventId || current.recurrence || !current.start?.dateTime || current.locked || current.status === "cancelled")
        throw new GoogleToolError(400, "Only individual timed, unlocked events can be edited here. Open Google Calendar for recurring or all-day events.");
      before = eventSnapshot(current);
    }
    after = { ...draft, calendarId: account.calendar_id, calendarName: calendar.summary ?? account.calendar_id,
      account: account.account_email, notifications: draft.eventId ? "Google will notify existing attendees of changes." : "No attendees or invitations will be added." };
  }
  const id = randomUUID();
  const { rows } = await client.query(`INSERT INTO nexus_google_proposals
    (id,user_id,generation,kind,before_encrypted,after_encrypted,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,now()+interval '15 minutes') RETURNING *`,
    [id, account.user_id, account.generation, kind, encrypt(JSON.stringify(before)), encrypt(JSON.stringify(after))]);
  return proposalView(rows[0]);
}
export async function decideGoogleChange(client: PoolClient, userId: number, input: NexusGoogleInput) {
  const { rows } = await client.query("SELECT * FROM nexus_google_proposals WHERE id=$1 AND user_id=$2", [input.proposalId, userId]);
  const row = rows[0];
  if (!row) throw new GoogleToolError(404, "Proposal not found.");
  if (row.content_deleted_at || row.status !== "pending") throw new GoogleToolError(409, "This proposal has already been processed or its content was deleted. Check its status; do not resend it.");
  if (input.decision === "reject") {
    const result = await client.query("UPDATE nexus_google_proposals SET status='rejected' WHERE id=$1 AND user_id=$2 RETURNING *", [row.id, userId]);
    return proposalView(result.rows[0]);
  }
  if (input.decision !== "approve" || input.confirmed !== true) throw new GoogleToolError(400, "Review the exact proposal and explicitly confirm approval.");
  const account = await accountFor(client, userId);
  if (account.generation !== row.generation || row.expires_at.getTime() <= Date.now()) {
    await client.query("UPDATE nexus_google_proposals SET status='stale' WHERE id=$1", [row.id]);
    throw new GoogleToolError(409, "This proposal expired or its Google settings changed. Create a new proposal.");
  }
  requireService(account, row.kind, true);
  const before = JSON.parse(decrypt(row.before_encrypted));
  const after = JSON.parse(decrypt(row.after_encrypted));
  if (row.kind === "event") {
    const calendar = await calendarDetails(client, account);
    if (!canEditCalendar(calendar) || after.calendarId !== account.calendar_id)
      throw new GoogleToolError(403, "You no longer have permission for this calendar.");
    if (after.eventId) {
      const current = await googleRequest(client, account, "event", `/calendars/${encodeURIComponent(after.calendarId)}/events/${encodeURIComponent(after.eventId)}`);
      if (!before.etag || before.etag !== current.etag) {
        await client.query("UPDATE nexus_google_proposals SET status='stale' WHERE id=$1", [row.id]);
        throw new GoogleToolError(409, "This event changed in Google. Search again and create a new proposal.");
      }
    }
  }
  // Commit a one-way claim BEFORE the external side effect. A crash leaves
  // 'executing', never a retryable pending record. No automatic sends/retries.
  const claim = await client.query("UPDATE nexus_google_proposals SET status='executing' WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id", [row.id, userId]);
  if (!claim.rowCount) throw new GoogleToolError(409, "This proposal was already claimed.");
  let sourceUrl = "";
  try {
    if (row.kind === "mail") {
      const result = await googleRequest(client, account, "mail", "/messages/send",
        { method: "POST", body: JSON.stringify({ raw: mimeMessage(account.account_email, mailDraft.parse(after), row.id) }) });
      z.object({ id: z.string().min(1), threadId: z.string().min(1) }).parse(result);
      sourceUrl = `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account.account_email)}#sent/${encodeURIComponent(result.threadId)}`;
    } else {
      const draft = eventDraft.parse(after);
      const base = `/calendars/${encodeURIComponent(after.calendarId)}/events`;
      // Google event ids accept base32hex; a UUID without hyphens fits that alphabet.
      const body = { ...(draft.eventId ? {} : { id: row.id.replaceAll("-", "") }),
        summary: draft.title, description: draft.description, location: draft.location,
        start: { dateTime: draft.start, timeZone: draft.timeZone }, end: { dateTime: draft.end, timeZone: draft.timeZone } };
      const result = await googleRequest(client, account, "event",
        `${base}${draft.eventId ? `/${encodeURIComponent(draft.eventId)}` : ""}?sendUpdates=all`,
        { method: draft.eventId ? "PATCH" : "POST", headers: draft.eventId ? { "If-Match": before.etag } : {},
          body: JSON.stringify(body) });
      z.object({ id: z.string().min(1) }).parse(result);
      sourceUrl = googleLink(result.htmlLink);
    }
  } catch (error) {
    const stale = error instanceof GoogleToolError && error.status === 409;
    await client.query("UPDATE nexus_google_proposals SET status=$2 WHERE id=$1", [row.id, stale ? "stale" : "uncertain"]);
    throw new GoogleToolError(stale ? 409 : 502, stale ? "The event changed during approval. Create a new proposal." :
      "The outcome is uncertain. Do not resend: check Gmail or Google Calendar first. This proposal cannot be executed again.");
  }
  const result = await client.query("UPDATE nexus_google_proposals SET status='completed',source_url=$2 WHERE id=$1 RETURNING *", [row.id, sourceUrl]);
  return proposalView(result.rows[0]);
}
