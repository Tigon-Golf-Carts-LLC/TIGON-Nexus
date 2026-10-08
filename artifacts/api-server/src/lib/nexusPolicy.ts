import { z } from "zod/v4";
import { isDeepStrictEqual } from "node:util";
import { workflowAction, type WorkflowJob } from "./nexusWorkflowPolicy";

export const nexusAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("update_website_strategy"), websiteId: z.number().int().positive(), strategyNotes: z.string().max(10000) }).strict(),
  z.object({ kind: z.literal("resolve_alert"), alertId: z.number().int().positive() }).strict(),
  workflowAction,
]);
export const nexusReply = z.object({
  reply: z.string().min(1).max(20000),
  action: nexusAction.nullable().optional(),
});
export type NexusAction = z.infer<typeof nexusAction> | { kind: "google_change"; proposalId: string };
export interface Proposal {
  id: string; kind: NexusAction["kind"]; description: string;
  action: NexusAction; before: unknown; after: unknown;
  status: "pending" | "approved" | "rejected" | "stale" | "executing" | "uncertain" | "failed";
  expiresAt: string;
  job?: WorkflowJob;
}
export interface NexusMessage {
  role: "user" | "assistant"; content: string; createdAt: string; proposal?: Proposal;
  googlePrivate?: boolean;
  sources?: { title: string; url: string }[];
}
export function canApprove(role: string | undefined) { return role === "admin" || role === "analyst"; }
export function isStale(proposal: Proposal, current: unknown, now = Date.now()) {
  const expiry = Date.parse(proposal.expiresAt);
  return !Number.isFinite(expiry) || expiry <= now || !isDeepStrictEqual(current, proposal.before);
}
export function validateWav(encoded: string) {
  const data = Buffer.from(encoded, "base64");
  if (data.length < 44 || data.length > 4_000_000 || data.toString("ascii", 0, 4) !== "RIFF" ||
      data.toString("ascii", 8, 12) !== "WAVE") throw new Error("Send a WAV recording under 4 MB.");
  // Accept only the browser encoder's PCM mono 24kHz/16-bit format (max 30s).
  if (data.toString("ascii", 12, 16) !== "fmt " || data.readUInt32LE(16) !== 16 ||
      data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1 ||
      data.readUInt32LE(24) !== 24000 || data.readUInt16LE(34) !== 16 ||
      data.toString("ascii", 36, 40) !== "data" || data.readUInt32LE(40) > 24000 * 2 * 31 ||
      data.readUInt32LE(40) !== data.length - 44) throw new Error("Record up to 30 seconds of mono WAV audio.");
}
