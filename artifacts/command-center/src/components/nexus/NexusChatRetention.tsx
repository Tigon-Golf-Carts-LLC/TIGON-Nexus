import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NexusChatRetentionInput, NexusChatRetentionResult } from "@workspace/api-client-react";
import { nexusFetch } from "@/lib/nexus";

export default function NexusChatRetention() {
  const { userId } = useAuth();
  return userId ? <Retention key={userId} userId={userId} /> : null;
}

function Retention({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const key = ["nexus", "chat-retention", userId];
  const state = useQuery({ queryKey: key, queryFn: () => nexusFetch<NexusChatRetentionResult>("/conversations/retention"), staleTime: 0, refetchInterval: 30_000 });
  const [days, setDays] = useState<0 | 7 | 30 | 90 | null>(null);
  const [preview, setPreview] = useState<NexusChatRetentionResult | null>(null);
  const [saved, setSaved] = useState(false);
  const cmd = useMutation({
    mutationFn: (input: NexusChatRetentionInput) => nexusFetch<NexusChatRetentionResult>("/conversations/retention", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (result, input) => {
      if (input.command === "preview") setPreview(result);
      else { qc.setQueryData(key, result); setPreview(null); setDays(null); setSaved(true); void qc.invalidateQueries({ queryKey: ["nexus"] }); }
    },
  });
  const button = "rounded border border-border px-3 py-2 text-sm disabled:opacity-50";
  return <section aria-labelledby="chat-retention-title" className="space-y-3 rounded-md border border-border bg-card p-4">
    <h2 id="chat-retention-title" className="font-semibold">Private NEXUS chat retention</h2>
    <p className="text-sm text-muted-foreground">Separate from Google proposal cleanup. Applies only to your chats, including text, voice transcripts, search results and proposal copies. Off by default, even if Google proposal retention is enabled.</p>
    {state.isLoading ? <p>Loading chat retention…</p> : state.error ? <p role="alert">Could not load chat retention. <button onClick={() => void state.refetch()} className="underline">Retry</button></p> : <>
      <p className="text-sm">Current setting: {state.data?.days ? `${state.data.days} days since last conversation update` : "Off — keep until manually deleted"}.</p>
      {!state.isFetchedAfterMount ? <p role="status" className="text-sm">Checking current cleanup health…</p> : state.data?.health ? <div className="space-y-1 text-sm" role="status">
        <p>Last successful cleanup: {state.data.health.lastSuccessAt ? new Date(state.data.health.lastSuccessAt).toLocaleString() : "No successful cleanup recorded"}.</p>
        <p>Your eligible backlog: {state.data.health.eligibleCount} conversations.</p>
        <p>{{
          off: "Automatic cleanup is off.",
          pending: "Policy saved; waiting for a successful scheduled cleanup under this policy.",
          healthy: "Cleanup is up to date. No conversations currently qualify for deletion.",
          backlog: "Cleanup succeeded, but eligible conversations remain. Further scheduled runs are needed.",
          delayed: "Cleanup is delayed: no successful run for this policy in over 2 hours. Saving a policy does not complete deletion.",
          failed: "The last cleanup attempt failed. Deletion is not confirmed; scheduled cleanup will retry.",
          skipped: "The last cleanup attempt was skipped because another request was using your chats. Scheduled cleanup will retry.",
        }[state.data.health.status]}</p>
        {state.data.health.lastAttemptAt && <p className="text-xs text-muted-foreground">Last attempt: {new Date(state.data.health.lastAttemptAt).toLocaleString()}.</p>}
      </div> : <p role="status" className="text-sm">Cleanup health is unavailable. Saving a policy does not confirm deletion.</p>}
      <label htmlFor="chat-retention-days" className="block text-sm">Automatically delete inactive conversations</label>
      <select id="chat-retention-days" value={days ?? state.data?.days ?? 0} disabled={cmd.isPending} className="max-w-full rounded border border-border bg-background p-2 text-sm"
        onChange={e => { setDays(Number(e.target.value) as 0 | 7 | 30 | 90); setPreview(null); setSaved(false); cmd.reset(); }}>
        <option value={0}>Off</option><option value={7}>After 7 days</option><option value={30}>After 30 days</option><option value={90}>After 90 days</option>
      </select>
      <p className="text-xs text-muted-foreground">Deletes whole conversations based on their last update, not individual message age. Cleanup runs at startup and hourly, up to 200 conversations per run across all users. Reading a chat does not reset its age. Large histories may take multiple runs.</p>
      <button type="button" className={button} disabled={cmd.isPending || days === null || days === state.data?.days} onClick={() => { setSaved(false); cmd.mutate({ command: "preview", days: days! }); }}>Preview chat deletion</button>
      {preview && <div role="alertdialog" aria-label="Confirm private chat retention" className="space-y-3 rounded border border-destructive/50 p-3 text-sm">
        <p>{preview.days ? `${preview.count} of your conversations currently qualify for permanent deletion (last updated on or before ${new Date(preview.before!).toLocaleString()}). Future chats will also expire after ${preview.days} inactive days. Counts can change before cleanup runs.` : "Turn off automatic chat deletion? Already deleted chats cannot be restored."}</p>
        <p>Deletion cannot be undone. This does not delete Google proposal records or their execution safety records, change Google data, remove existing backups, or cancel running jobs. Google proposal retention stays unchanged.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={cmd.isPending} onClick={() => { setPreview(null); cmd.reset(); }}>Cancel</button>
          <button type="button" className={button} disabled={cmd.isPending} onClick={() => cmd.mutate({ command: "confirm", token: preview.token, confirmed: true })}>Confirm chat retention</button>
        </div>
      </div>}
    </>}
    {cmd.error && <p role="alert" className="text-sm text-destructive">{cmd.error.message}</p>}
    {saved && <p role="status" className="text-sm">Chat retention saved. No chats were deleted by saving; eligible chats will be removed during scheduled cleanup.</p>}
  </section>;
}
