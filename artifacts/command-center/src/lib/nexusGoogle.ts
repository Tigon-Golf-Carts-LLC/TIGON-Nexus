import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import type { GetNexusGoogleParams, NexusGoogleInput, NexusGoogleResult, NexusGoogleStatus, NexusGoogleProposal } from "@workspace/api-client-react";
import { nexusFetch } from "@/lib/nexus";

export const googleKeys = {
  all: (userId: string) => ["nexus", "google", userId] as const,
  state: (userId: string) => ["nexus", "google", userId, "state"] as const,
  calendars: (userId: string) => ["nexus", "google", userId, "calendars"] as const,
};

export function runGoogle(input: NexusGoogleInput) {
  return nexusFetch<NexusGoogleResult>("/google/command", { method: "POST", body: JSON.stringify(input) });
}

export function useGoogleState(params: GetNexusGoogleParams = {}) {
  const { userId } = useAuth();
  const uid = userId ?? "signed-out";
  const query = useQuery({
    queryKey: [...googleKeys.state(uid), params],
    queryFn: () => {
      const search = new URLSearchParams();
      if (params.status) search.set("status", params.status);
      if (params.cursor) search.set("cursor", params.cursor);
      return nexusFetch<NexusGoogleStatus>(`/google?${search}`);
    },
    enabled: !!userId,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  return { ...query, uid };
}

/** Runs a command; on success refreshes this user's GET state. Never optimistic. */
export function useGoogleCommand(opts?: { refresh?: boolean }) {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const uid = userId ?? "signed-out";
  return useMutation({
    mutationFn: runGoogle,
    onSettled: () => {
      if (opts?.refresh !== false) void qc.invalidateQueries({ queryKey: googleKeys.state(uid) });
    },
  });
}

export function useGoogleCalendars(enabled: boolean) {
  const { userId } = useAuth();
  const uid = userId ?? "signed-out";
  return useQuery({
    queryKey: googleKeys.calendars(uid),
    queryFn: () => runGoogle({ command: "calendars" }),
    enabled: enabled && !!userId,
    staleTime: 120_000,
  });
}

export const STATUS_LABEL: Record<NexusGoogleProposal["status"], string> = {
  pending: "Awaiting your decision",
  rejected: "Rejected",
  executing: "Executing",
  completed: "Completed",
  uncertain: "Outcome uncertain",
  stale: "Expired or invalidated",
  failed: "Failed",
};

export const STATUS_TONE: Record<NexusGoogleProposal["status"], string> = {
  pending: "border-primary/50 text-primary bg-primary/10",
  rejected: "border-border text-muted-foreground",
  executing: "border-amber-500/50 text-amber-600 dark:text-amber-400 bg-amber-500/10",
  completed: "border-emerald-500/50 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
  uncertain: "border-amber-500/50 text-amber-600 dark:text-amber-400 bg-amber-500/10",
  stale: "border-border text-muted-foreground",
  failed: "border-destructive/50 text-destructive bg-destructive/10",
};

export function fmtDate(s?: string, timeZone?: string) {
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} (all day)`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toLocaleString(undefined, timeZone ? { timeZone } : undefined);
}
