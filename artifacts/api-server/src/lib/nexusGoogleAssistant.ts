import type { NexusGoogleInput } from "@workspace/api-zod";
import { RunNexusGoogleCommandBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { accountFor, withGoogleOwner } from "./nexusGoogleClient";
import { GoogleToolError } from "./nexusGooglePolicy";
import { decideGoogleChange, draftGoogleChange, googleSearch, proposalView } from "./nexusGoogleTools";
import { canApprove, type NexusMessage, type Proposal } from "./nexusPolicy";
import { encrypt, decrypt } from "./crypto";

export const googleHelp = `Your personal Google tools work in chat and local voice. Connect under Settings → My Gmail and Calendar first.
Try “search my email for from:someone@example.com”, “check my calendar”, or:
/google mail <Gmail query>
/google events {"timeMin":"2026-11-03T00:00:00+00:00","timeMax":"2026-11-04T00:00:00+00:00","q":"meeting"}
/google draft-mail {"to":"someone@example.com","subject":"Hello","body":"Your message"}
/google draft-event {"title":"Meeting","start":"2026-11-03T10:00:00+00:00","end":"2026-11-03T11:00:00+00:00","timeZone":"Europe/London"}
You can also say: draft an email to someone@example.com subject Hello body Your message.
For a timed meeting: schedule meeting Review from 2026-11-03T10:00:00+00:00 to 2026-11-03T11:00:00+00:00 timezone Europe/London.
To edit an individual timed event, add its eventId from search to /google draft-event and specify all replacement fields.
Drafts never send or change Google records until you review the exact card and explicitly confirm. Spoken approval is not accepted. Searches show source snippets/details, not AI summaries; these tools use no paid AI.`;

/** Only the current user's direct utterance is parsed. Provider content/history is never dispatched. */
export function googleAssistantCommand(text: string): NexusGoogleInput | "help" | null {
  const explicit = text.match(/^\/google\s+(mail|events|draft-mail|draft-event)\s+([\s\S]+)$/i);
  if (explicit) {
    if (explicit[1].toLowerCase() === "mail") return { command: "searchMail", q: explicit[2] };
    try {
      const body = JSON.parse(explicit[2]);
      if (!body || Array.isArray(body) || typeof body !== "object") return "help";
      const command = { events: "searchEvents", "draft-mail": "draftMail", "draft-event": "draftEvent" }[explicit[1].toLowerCase()] as NexusGoogleInput["command"];
      // Set command LAST: user JSON cannot select connect, decide, or other tools.
      return { ...body, command };
    } catch { return "help"; }
  }
  const draft = text.match(/^(?:please\s+)?(?:draft|prepare|write|send)\s+(?:an?\s+)?(?:email|message)\s+to\s+(\S+)\s+subject\s+(.+?)\s+body\s+([\s\S]+)$/i);
  if (draft) return { command: "draftMail", to: draft[1], subject: draft[2], body: draft[3] };
  const event = text.match(/^(?:please\s+)?(?:schedule|draft|prepare|create)\s+(?:a\s+)?(?:meeting|calendar event)\s+(.+?)\s+from\s+(\S+)\s+to\s+(\S+)\s+timezone\s+(\S+)$/i);
  if (event) return { command: "draftEvent", title: event[1], start: event[2], end: event[3], timeZone: event[4] };
  const mail = text.match(/^(?:please\s+)?(?:search|find|show|summarize|read)\s+(?:my\s+)?(?:gmail|emails?|mail|inbox|messages)(?:\s+for|\s+about)?(?:\s+([\s\S]+))?$/i);
  if (mail) return { command: "searchMail", q: mail[1] ?? "newer_than:7d" };
  if (/^(?:please\s+)?(?:check|show|search|summarize|read)\s+(?:my\s+)?(?:google\s+)?(?:calendar|meetings|events)[.!?]?$/i.test(text)) {
    return { command: "searchEvents", timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 7 * 86400000).toISOString() };
  }
  if (/^\/google\b/i.test(text) || /\b(?:gmail|email|calendar|inbox|meeting)\b/i.test(text)) return "help";
  return null;
}

function chatProposal(p: ReturnType<typeof proposalView>): Proposal {
  return { id: p.id, kind: "google_change", action: { kind: "google_change", proposalId: p.id },
    description: p.kind === "mail" ? "Send this email from your personal Google account" : "Apply this calendar change; existing attendees may be notified",
    before: p.before, after: p.after, expiresAt: p.expiresAt,
    status: p.status === "completed" ? "approved" : p.status };
}

export async function runGoogleAssistant(userId: number, role: string | undefined, command: NexusGoogleInput | "help"): Promise<NexusMessage> {
  const base = { role: "assistant" as const, createdAt: new Date().toISOString(), googlePrivate: true };
  if (command === "help") return { ...base, content: googleHelp };
  command = RunNexusGoogleCommandBody.parse(command);
  return withGoogleOwner(userId, async client => {
    const account = await accountFor(client, userId);
    if (command.command === "searchMail" || command.command === "searchEvents") {
      const items = await googleSearch(client, account, command);
      return { ...base,
        content: `Your Google account: ${account.account_email}. ${items.length} result(s), limited to 20. Source snippets/details only; no AI processing.\n\n` +
          (items.length ? items.map(i => `${i.title}\n${i.owner}${i.start ? `\nEvent ID: ${i.id}\n${i.start} → ${i.end} (${i.timeZone})` : ""}\n${i.text}`).join("\n\n") : "No matching messages or events."),
        sources: items.map(i => ({ title: i.title, url: i.sourceUrl })) };
    }
    if (!canApprove(role)) throw new GoogleToolError(403, "Only analysts and administrators can prepare external changes.");
    const proposal = await draftGoogleChange(client, account, command);
    return { ...base, content: "I prepared a private draft, not an external change. Review the exact card in chat (stop voice capture first), then explicitly confirm. Google-tool processing used no paid AI. For a different draft, reject this one and request another.", proposal: chatProposal(proposal) };
  });
}

/** Claim/outcome lives in the Google ledger, not in the conversation transaction. */
export async function decideGoogleAssistant(userId: number, proposal: Proposal, decision: "approve" | "reject", confirmed: boolean) {
  return withGoogleOwner(userId, async client => {
    try {
      const result = await decideGoogleChange(client, userId, { command: "decide", proposalId: proposal.id, decision, confirmed });
      return { proposal: chatProposal(result), content: result.status === "completed" ? `Your explicitly approved Google change completed.${result.sourceUrl ? ` Check Google: ${result.sourceUrl}` : ""}` : `Google request is ${result.status}.` };
    } catch (error) {
      if (!(error instanceof GoogleToolError)) throw error;
      const { rows } = await client.query("SELECT * FROM nexus_google_proposals WHERE id=$1 AND user_id=$2", [proposal.id, userId]);
      // Preserve failures/uncertainty in the conversation; never tell the user a lost response means no write.
      if (!rows[0]) return { proposal: { ...proposal, status: "stale" as const }, content: "This Google request no longer exists. No retry was performed." };
      const current = chatProposal(proposalView(rows[0]));
      if (current.status === "pending") throw error;
      return { proposal: current, content: error.message };
    }
  });
}

// Keep Google results, draft bodies and direct Google requests encrypted in chat storage.
// They are also excluded from subsequent local/cloud model prompts.
export function storeGoogleMessages(messages: NexusMessage[]) {
  return messages.map(m => m.googlePrivate ? { role: m.role, createdAt: m.createdAt,
    content: "[Private Google content]", googleEncrypted: encrypt(JSON.stringify(m)) } : m);
}
export function revealGoogleMessages(messages: any[]): NexusMessage[] {
  return messages.map(m => m.googleEncrypted ? { ...JSON.parse(decrypt(m.googleEncrypted)), googlePrivate: true } : m);
}

export async function refreshGoogleChatProposals(messages: NexusMessage[], userId: number) {
  const ids = messages.flatMap(m => m.proposal?.kind === "google_change" ? [m.proposal.id] : []);
  if (!ids.length) return messages;
  const { rows } = await pool.query("SELECT * FROM nexus_google_proposals WHERE user_id=$1 AND id=ANY($2::uuid[])", [userId, ids]);
  const current = new Map(rows.map(r => [r.id, r]));
  return messages.map(m => {
    if (m.proposal?.kind !== "google_change") return m;
    const row = current.get(m.proposal.id);
    return { ...m, proposal: row ? chatProposal(proposalView(row)) : { ...m.proposal, status: "stale" as const } };
  });
}
