import { z } from "zod/v4";
import { GEO_MODES } from "./geoCatalog";

export const workflowAction = z.object({
  kind: z.literal("run_workflow"),
  websiteId: z.number().int().positive().optional(),
  targetUrl: z.string().url().regex(/^https?:\/\//i).optional(),
  mode: z.enum([...GEO_MODES, "skill"]),
  provider: z.enum(["claude", "openai", "gemini"]),
  skillId: z.number().int().positive().optional(),
  instructions: z.string().max(10000).default(""),
  externalSearch: z.boolean().default(false),
}).strict().refine(v => !!v.websiteId !== !!v.targetUrl, "Choose exactly one target")
  .refine(v => {
    if (!v.targetUrl) return true;
    try { const url = new URL(v.targetUrl); return !url.username && !url.password; }
    catch { return false; }
  }, "Use a valid URL without embedded credentials")
  .refine(v => (v.mode === "skill") === !!v.skillId, "Choose a skill only for skill mode");
export type WorkflowAction = z.infer<typeof workflowAction>;
export class WorkflowInputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export interface WorkflowJob {
  status: "queued" | "running" | "completed" | "failed" | "interrupted";
  startedAt: string;
  runId?: number;
  error?: string;
  report?: string;
  stage?: string;
  outputs?: { id: string; name: string }[];
}
