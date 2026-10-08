import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetGeoConfig, useListWebsites, useListNexusSkills } from "@workspace/api-client-react";
import { nexusFetch, nexusKeys, useActiveConversation, useCreateNexusConversation, useNexusConversation, useDecideNexusAction, type NexusConversation } from "@/lib/nexus";
import ProposalCard from "./ProposalCard";
import { Button } from "@/components/ui/button";

export default function WorkflowComposer({ role }: { role?: string }) {
  const config = useGetGeoConfig();
  const websites = useListWebsites();
  const skills = useListNexusSkills();
  const [id, setId] = useActiveConversation();
  const conversation = useNexusConversation(id);
  const create = useCreateNexusConversation();
  const decide = useDecideNexusAction();
  const qc = useQueryClient();
  const [mode, setMode] = useState("quick");
  const [target, setTarget] = useState("");
  const [url, setUrl] = useState("");
  const [external, setExternal] = useState(false);
  const [skillId, setSkillId] = useState("");
  const [provider, setProvider] = useState("claude");
  const [instructions, setInstructions] = useState("");
  const [search, setSearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canRun = role === "admin" || role === "analyst";
  const cfg = config.data as { modes?: string[]; providers?: { id: string; available: boolean }[]; externalSearch?: { available: boolean; modes: string[] } } | undefined;
  const entries = (skills.data ?? []) as unknown as { id: number; name: string; kind: string; enabled: boolean; executionSupport?: { status: string } }[];
  const selected = entries.find(s => String(s.id) === skillId);
  const hosted = mode === "report-pdf" || (mode === "skill" && selected?.kind === "script");
  const field = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";
  async function propose() {
    setBusy(true); setError("");
    try {
      const conversationId = id ?? (await create.mutateAsync("GEO and Skills workflows")).id;
      setId(conversationId);
      const result = await nexusFetch<NexusConversation>(`/conversations/${conversationId}/workflows`, {
        method: "POST", body: JSON.stringify({ kind: "run_workflow", mode, provider: hosted ? "claude" : provider,
          ...(external ? { targetUrl: url } : { websiteId: Number(target) }),
          ...(mode === "skill" ? { skillId: Number(skillId) } : {}), instructions,
          externalSearch: search && !!cfg?.externalSearch?.modes.includes(mode),
        }),
      });
      qc.setQueryData(nexusKeys.conv(conversationId), result);
      void qc.invalidateQueries({ queryKey: nexusKeys.list });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not prepare workflow"); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3" aria-labelledby="workflow-heading">
    <h2 id="workflow-heading" className="font-semibold">GEO and Skills — run with approval</h2>
    <p className="text-sm text-muted-foreground">Preparing a proposal is free. Review its exact scope and paid usage before approving. Skills require an admin. No application-server shell or automatic workflow reruns.</p>
    {(config.isError || websites.isError || skills.isError) && <p role="alert">Could not load workflow options. Reload to retry.</p>}
    <form className="grid gap-3 rounded-md border p-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void propose(); }}>
      <label>Mode<select className={field} value={mode} onChange={e => { setMode(e.target.value); setSearch(false); }}>
        {(cfg?.modes ?? []).map(m => <option key={m}>{m}</option>)}
        {role === "admin" && <option value="skill">Skills workflow</option>}
      </select></label>
      <label>Provider<select className={field} value={hosted ? "claude" : provider} disabled={hosted} onChange={e => setProvider(e.target.value)}>
        {["claude", "openai", "gemini"].map(p => <option key={p} disabled={!hosted && !cfg?.providers?.find(v => v.id === p)?.available}>{p}</option>)}
      </select>{hosted && <span className="text-xs">Claude hosted sandbox required</span>}</label>
      <label className="sm:col-span-2"><input type="checkbox" checked={external} onChange={e => setExternal(e.target.checked)} /> External website instead of portfolio asset</label>
      {external ? <label>Target URL<input className={field} type="url" required placeholder="https://example.com" value={url} onChange={e => setUrl(e.target.value)} /></label>
        : <label>Portfolio website<select className={field} required value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">Select a website</option>{websites.data?.map(w => <option key={w.id} value={w.id}>{w.displayName || w.domain} — {w.domain}</option>)}
        </select></label>}
      {mode === "skill" && <label>Skill<select className={field} required value={skillId} onChange={e => setSkillId(e.target.value)}>
        <option value="">Select a skill</option>{entries.filter(s => s.enabled && s.kind !== "reference" && s.executionSupport?.status !== "unsupported").map(s => <option key={s.id} value={s.id}>{s.name} ({s.kind})</option>)}
      </select></label>}
      <label className="sm:col-span-2">Instructions<textarea className={field} maxLength={10000} value={instructions} onChange={e => setInstructions(e.target.value)} /></label>
      {cfg?.externalSearch?.available && cfg.externalSearch.modes.includes(mode) && <label className="sm:col-span-2"><input type="checkbox" checked={search} onChange={e => setSearch(e.target.checked)} /> Include paid external search (estimate shown in proposal)</label>}
      <Button type="submit" disabled={!canRun || busy || !cfg}>{busy ? "Preparing…" : "Prepare approval proposal"}</Button>
      {!canRun && <p className="text-sm">Analyst or admin permission is required.</p>}
    </form>
    {(error || decide.error || conversation.error) && <p role="alert" className="text-destructive">{error || decide.error?.message || conversation.error?.message}</p>}
    {conversation.data?.messages.filter(m => m.proposal?.kind === "run_workflow").map(m => <ProposalCard key={m.proposal!.id} proposal={m.proposal!}
      canApprove={canRun} busy={decide.isPending} onDecide={decision => decide.mutate({ id: id!, actionId: m.proposal!.id, decision })} />)}
    {id && <p className="text-xs text-muted-foreground">Proposals, progress and reports are saved in the active NEXUS conversation and remain available after reload.</p>}
  </section>;
}
