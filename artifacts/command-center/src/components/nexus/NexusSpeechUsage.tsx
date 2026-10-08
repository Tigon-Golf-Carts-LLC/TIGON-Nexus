import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NexusSpeechUsage as Usage } from "@workspace/api-client-react";
import { nexusFetch } from "@/lib/nexus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const speechUsageKey = ["nexus", "speech-usage"];

export default function NexusSpeechUsage() {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const usage = useQuery({ queryKey: speechUsageKey, queryFn: () => nexusFetch<Usage>("/speech-usage"), refetchInterval: 15000 });
  const save = useMutation({
    mutationFn: (monthlyCharacters: number) => nexusFetch<Usage>("/speech-quota", { method: "PUT", body: JSON.stringify({ monthlyCharacters }) }),
    onSuccess: data => { client.setQueryData(speechUsageKey, data); setDraft(null); setSaved(true); },
  });
  const data = usage.data;
  const value = draft ?? String(data?.monthlyCharacters ?? 0);
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= 2147483647;
  return <section className="space-y-3 border-t border-border pt-4" aria-label="ElevenLabs usage">
    <h3 className="text-sm font-medium">ElevenLabs usage & monthly limit</h3>
    <p className="text-xs text-muted-foreground">Shared by all users. Resets each calendar month at 00:00 UTC. Counts requested Unicode characters, not credits or dollars. Failed and pending requests remain counted because ElevenLabs may have charged them. Reply text is not stored in this ledger.</p>
    {usage.isLoading && <p role="status">Loading speech usage…</p>}
    {usage.isError && <p role="alert" className="text-sm text-destructive">Could not load usage: {usage.error.message} <button className="underline" onClick={() => void usage.refetch()}>Retry</button></p>}
    {data && <>
      <p className="text-sm">{data.month} (UTC): <strong>{data.usedCharacters.toLocaleString()} / {data.monthlyCharacters.toLocaleString()}</strong> characters counted · {Math.max(0, data.monthlyCharacters - data.usedCharacters).toLocaleString()} remaining</p>
      {data.monthlyCharacters === 0 && <p className="text-sm">Paid speech is disabled until an administrator sets a limit.</p>}
      {data.canManage && (data.warning === "approaching" || data.warning === "reached") && <div role="status" aria-live="polite" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
        <p className="font-medium">{data.warning === "reached" ? "Monthly voice character safety limit reached" : "Monthly voice character safety limit nearly reached"}</p>
        <p className="mt-1">{data.warning === "reached"
          ? "New ElevenLabs generations are blocked until the next UTC calendar month or an administrator raises the limit."
          : "At least 80% of this month’s requested-character allowance has been used. Review usage and the limit below before it runs out."}</p>
        <p className="mt-1">This is the shared character safety limit, not ElevenLabs credits, a provider balance, or dollar costs. Each paid generation still requires your confirmation.</p>
      </div>}
      {data.canManage ? <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (valid) save.mutate(Number(value)); }}>
        <Label htmlFor="speech-quota">Monthly character limit (0 disables paid speech)</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="speech-quota" className="w-48" type="number" min="0" max="2147483647" step="1" value={value} onChange={e => { setDraft(e.target.value); setSaved(false); }} />
          <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Saving…" : "Save limit"}</Button>
        </div>
        <p className="text-xs text-muted-foreground">Applies immediately and to future months. Lowering the limit does not cancel requests already reserved.</p>
        {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        {saved && <p role="status" className="text-sm">Monthly limit saved.</p>}
      </form> : <p className="text-xs text-muted-foreground">Only administrators can change this limit.</p>}
      <details>
        <summary className="cursor-pointer text-sm">Latest 50 speech attempts</summary>
        {data.recent.length === 0 ? <p className="py-2 text-sm">No ElevenLabs speech attempts recorded yet.</p> :
          <div className="overflow-x-auto"><table className="w-full text-left text-xs">
            <thead><tr>{["Time", "Provider / model", "Requested", "Result", "Provider-reported usage"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>{data.recent.map(row => <tr key={row.id} className="border-t border-border">
              <td className="p-2 whitespace-nowrap">{new Date(row.createdAt).toLocaleString()}</td>
              <td className="p-2">{row.provider} / {row.model}</td>
              <td className="p-2">{row.requestedCharacters.toLocaleString()}</td>
              <td className="p-2">{row.result === "pending" ? "Pending / outcome unknown" : row.result}</td>
              <td className="p-2">{row.providerUsage ? Object.entries(row.providerUsage).map(([key, count]) => `${key}: ${count}`).join(", ") : "Not reported"}</td>
            </tr>)}</tbody>
          </table></div>}
      </details>
    </>}
  </section>;
}
