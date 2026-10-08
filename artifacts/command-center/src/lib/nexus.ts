import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@clerk/react";

export type NexusProposalStatus = "pending" | "approved" | "rejected" | "stale" | "executing" | "uncertain" | "failed";
export interface NexusProposal {
  id: string;
  kind: string;
  description: string;
  before: unknown;
  after: unknown;
  status: NexusProposalStatus;
  job?: {
    status: "queued" | "running" | "completed" | "failed" | "interrupted";
    runId?: number; error?: string; report?: string; stage?: string;
    outputs?: { id: string; name: string }[];
  };
}
export interface NexusMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  proposal?: NexusProposal;
  sources?: { title: string; url: string }[];
}
export interface NexusConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}
export interface NexusConversation extends NexusConversationSummary {
  messages: NexusMessage[];
}
export interface NexusStatus {
  localAvailable: boolean;
  claudeAvailable: boolean;
  localVoiceAvailable: boolean;
  available: boolean;
  engine: "OpenJarvis";
  model: string;
  canApprove: boolean;
  capabilities: string[];
}

export class NexusError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const API = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/nexus`.replace(/^\/+/, "/");

export async function nexusFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      credentials: "include",
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new NexusError("Network error. Check your connection and try again.", 0);
  }
  if (res.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
        ? (body as { error: string }).error
        : `Request failed (${res.status})`;
    throw new NexusError(msg, res.status);
  }
  return body as T;
}

export const nexusKeys = {
  status: ["nexus", "status"] as const,
  list: ["nexus", "conversations"] as const,
  conv: (id: string) => ["nexus", "conversation", id] as const,
};

export function useNexusStatus() {
  return useQuery({ queryKey: nexusKeys.status, queryFn: () => nexusFetch<NexusStatus>("/status"), staleTime: 60_000 });
}

export function useNexusConversations() {
  return useQuery({ queryKey: nexusKeys.list, queryFn: () => nexusFetch<NexusConversationSummary[]>("/conversations") });
}

export function useNexusConversation(id: string | null) {
  return useQuery({
    queryKey: nexusKeys.conv(id ?? "none"),
    queryFn: () => nexusFetch<NexusConversation>(`/conversations/${encodeURIComponent(id!)}`),
    enabled: !!id,
    refetchInterval: query => query.state.data?.messages.some(m => m.proposal?.job && ["queued", "running"].includes(m.proposal.job.status)) ? 3000 : false,
  });
}

function useStoreConversation() {
  const qc = useQueryClient();
  return (c: NexusConversation) => {
    qc.setQueryData(nexusKeys.conv(c.id), c);
    void qc.invalidateQueries({ queryKey: nexusKeys.list });
  };
}

export function useCreateNexusConversation() {
  const store = useStoreConversation();
  return useMutation({
    mutationFn: (title?: string) =>
      nexusFetch<NexusConversation>("/conversations", { method: "POST", body: JSON.stringify(title ? { title } : {}) }),
    onSuccess: store,
  });
}

export function useSendNexusMessage() {
  const store = useStoreConversation();
  return useMutation({
    mutationFn: (v: { id: string; content: string; pagePath?: string; provider: "local" | "claude"; confirmPaid: boolean }) =>
      nexusFetch<NexusConversation>(`/conversations/${encodeURIComponent(v.id)}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: v.content, pagePath: v.pagePath, provider: v.provider, confirmPaid: v.confirmPaid }),
      }),
    onSuccess: store,
  });
}

export interface NexusVoiceResponse extends NexusConversation {
  audio?: { data: string; format: "wav" };
}

export function useSendNexusVoice() {
  const store = useStoreConversation();
  return useMutation({
    mutationFn: (v: { id: string; audio: string; pagePath?: string }) =>
      nexusFetch<NexusVoiceResponse>(`/conversations/${encodeURIComponent(v.id)}/voice`, {
        method: "POST",
        body: JSON.stringify({ audio: v.audio, format: "wav", pagePath: v.pagePath, provider: "claude", confirmPaid: true }),
      }),
    onSuccess: (r) => {
      const { audio: _audio, ...conv } = r;
      void _audio;
      store(conv);
    },
  });
}

export function useDecideNexusAction() {
  const store = useStoreConversation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; actionId: string; decision: "approve" | "reject" }) =>
      nexusFetch<NexusConversation>(
        `/conversations/${encodeURIComponent(v.id)}/actions/${encodeURIComponent(v.actionId)}`,
        { method: "POST", body: JSON.stringify({ decision: v.decision, confirmed: true }) },
      ),
    onSuccess: (conversation, request) => {
      store(conversation);
      if (request.decision === "approve") {
        void qc.invalidateQueries({
          predicate: (query) => /\/(websites|alerts|audit-logs|notifications)(\/|$|\?)/.test(String(query.queryKey[0])),
        });
      }
    },
  });
}

export function useDeleteNexusConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => nexusFetch<void>(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: nexusKeys.conv(id) });
      void qc.invalidateQueries({ queryKey: nexusKeys.list });
    },
  });
}

/* Shared active conversation across full page and compact dock. */
const ACTIVE_KEY = "nexus_active_conversation";
const EVT = "nexus:active-change";

function readActive(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useActiveConversation(): [string | null, (id: string | null) => void] {
  const { userId } = useAuth();
  const activeKey = `${ACTIVE_KEY}:${userId ?? "signed-out"}`;
  const [id, setId] = useState<string | null>(() => readActive(activeKey));
  useEffect(() => {
    const sync = () => setId(readActive(activeKey));
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [activeKey]);
  const set = useCallback((next: string | null) => {
    try {
      if (next) localStorage.setItem(activeKey, next);
      else localStorage.removeItem(activeKey);
    } catch {
      /* ignore */
    }
    setId(next);
    window.dispatchEvent(new Event(EVT));
  }, [activeKey]);
  return [id, set];
}

const COST_KEY = "nexus_cost_ack";
export function hasAckedCost(): boolean {
  try {
    return localStorage.getItem(COST_KEY) === "1";
  } catch {
    return false;
  }
}
export function ackCost() {
  try {
    localStorage.setItem(COST_KEY, "1");
  } catch {
    /* ignore */
  }
}

export const PROPOSAL_LABELS: Record<string, string> = {
  google_change: "Personal Google change",
  run_workflow: "Run GEO / Skills workflow",
  update_website_strategy: "Update website strategy",
  resolve_alert: "Resolve alert",
};
