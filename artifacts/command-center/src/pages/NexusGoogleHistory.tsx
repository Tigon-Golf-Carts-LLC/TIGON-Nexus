import { useEffect, useState } from "react";
import type { NexusGoogleHistoryPreview, NexusGoogleInput } from "@workspace/api-client-react";
import { useGoogleCommand } from "@/lib/nexusGoogle";

export default function NexusGoogleHistory({ retentionDays, connected }: { retentionDays: number; connected: boolean }) {
  const cmd = useGoogleCommand();
  const [days, setDays] = useState(retentionDays);
  const [preview, setPreview] = useState<NexusGoogleHistoryPreview | null>(null);
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { setDays(retentionDays); }, [retentionDays]);
  const run = (input: NexusGoogleInput) => {
    setMessage("");
    cmd.mutate(input, { onSuccess: r => {
      if (r.historyPreview) setPreview(r.historyPreview.count ? r.historyPreview : null);
      if (input.command === "historyPreview" && !r.historyPreview?.count) setMessage("No stored proposal content to delete.");
      else setMessage(r.message ?? "");
      setConfirmRetention(false);
    } });
  };
  const button = "rounded border border-border px-3 py-2 text-sm disabled:opacity-50";
  return <section aria-labelledby="google-history" className="space-y-3 rounded-md border border-border bg-card p-4">
    <h2 id="google-history" className="font-semibold">Private proposal history</h2>
    <p className="text-sm text-muted-foreground">Delete your local email and calendar proposal content without disconnecting Google. This removes recipients, subjects, message/event text, before/after previews and Google links. Pending approvals are invalidated.</p>
    <p className="text-xs text-muted-foreground">Request IDs, type, dates and non-retryable status records remain, including executing and uncertain outcomes. Check Gmail or Calendar for those outcomes before preparing another request. This does not delete anything in Google, chat conversations, other users’ history, or existing backups.</p>
    <button type="button" className={button} disabled={cmd.isPending} onClick={() => run({ command: "historyPreview" })}>Review history deletion</button>
    {preview && <div role="alertdialog" aria-labelledby="history-confirm" className="space-y-2 rounded border border-destructive/50 p-3 text-sm">
      <h3 id="history-confirm" className="font-medium">Permanently delete content from {preview.count} requests?</h3>
      <p>Includes requests created through {new Date(preview.before).toLocaleString()}. {preview.unknownCount} have executing or uncertain outcomes; their warning records will remain. This cannot be undone. Up to 200 requests are cleared per confirmation; newer requests are excluded.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={cmd.isPending} onClick={() => setPreview(null)}>Cancel</button>
        <button type="button" className={`${button} text-destructive`} disabled={cmd.isPending} onClick={() => run({ command: "clearHistory", historyBefore: preview.before, confirmed: true })}>{cmd.isPending ? "Deleting..." : "Confirm delete content"}</button>
      </div>
    </div>}
    <div className="space-y-2 border-t border-border pt-3">
      <label className="block text-sm" htmlFor="google-retention">Automatically delete proposal content</label>
      <select id="google-retention" className="max-w-full rounded border border-border bg-background p-2 text-sm" value={days} disabled={!connected || cmd.isPending} onChange={e => { setDays(Number(e.target.value)); setConfirmRetention(false); }}>
        <option value={0}>Never (manual deletion only)</option>
        <option value={7}>After 7 days</option>
        <option value={30}>After 30 days</option>
        <option value={90}>After 90 days</option>
      </select>
      <p className="text-xs text-muted-foreground">Age is measured from request creation. Startup and hourly cleanup removes up to 200 requests per run, so large histories may take multiple runs. Safety records and unknown-outcome warnings remain. Current setting: {retentionDays ? `${retentionDays} days` : "manual only"}.</p>
      <button type="button" className={button} disabled={!connected || cmd.isPending || days === retentionDays} onClick={() => setConfirmRetention(true)}>Review retention change</button>
      {confirmRetention && <div role="alertdialog" aria-label="Confirm retention" className="space-y-2 rounded border border-border p-3 text-sm">
        <p>{days ? `Automatically and permanently remove all the content described above from your existing and future requests older than ${days} days?` : "Stop automatic content deletion? Previously deleted content cannot be restored."} Your Google connection stays connected.</p>
        <button type="button" className={button} disabled={cmd.isPending} onClick={() => setConfirmRetention(false)}>Cancel</button>{" "}
        <button type="button" className={button} disabled={cmd.isPending} onClick={() => run({ command: "retention", retentionDays: days as 0 | 7 | 30 | 90, confirmed: true })}>Confirm retention</button>
      </div>}
    </div>
    {cmd.error && <p role="alert" className="text-sm text-destructive">{cmd.error.message}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
