import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe, useListWebsites, useGetSalesConfig, useListSalesRuns, useCreateSalesRun, useGetSalesRun,
  useDeleteSalesRun, downloadSalesPdf, getListSalesRunsQueryKey, getGetSalesRunQueryKey,
  type SalesRun, type SalesRunInputProvider,
} from "@workspace/api-client-react";
import {
  Briefcase, AlertTriangle, RefreshCw, History, Lock, FileCode2, Download, FileText, Trash2,
  ShieldCheck, Globe, Loader2, CircleCheck, CircleSlash,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { Markdown, downloadText, errorMessage, fmtDate } from "@/lib/geo";

const PROVIDER_LABELS: Record<string, string> = { claude: "Claude", openai: "OpenAI", gemini: "Gemini" };
const DRAFT_MODES = new Set(["outreach", "followup", "proposal"]);
const NONE = "__none__";

function normalizeUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname.includes(".") || u.username || u.password) return null;
    return u.href;
  } catch { return null; }
}

function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "report"; }

function StatusBadge({ status }: { status: SalesRun["status"] }) {
  const cls = status === "completed" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    : status === "failed" ? "border-destructive/40 bg-destructive/10 text-destructive"
    : "border-primary/40 bg-primary/10 text-primary";
  return <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${cls}`} data-testid={`status-run-${status}`}>
    {status === "running" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{status}
  </span>;
}

export default function SalesTeam() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const canRun = me?.role === "admin" || me?.role === "analyst";

  useEffect(() => { const prev = document.title; document.title = "AI Sales Team | TIGON Nexus"; return () => { document.title = prev; }; }, []);

  const configQ = useGetSalesConfig();
  const modes = useMemo(() => configQ.data?.modes ?? [], [configQ.data]);
  const providers = useMemo(() => (configQ.data?.providers ?? []).filter((p): p is SalesRunInputProvider => p === "claude" || p === "openai" || p === "gemini"), [configQ.data]);
  const websitesQ = useListWebsites();
  const websites = useMemo(() => websitesQ.data ?? [], [websitesQ.data]);

  const [mode, setMode] = useState("");
  const [provider, setProvider] = useState<SalesRunInputProvider>("claude");
  const [target, setTarget] = useState("");
  const [websiteId, setWebsiteId] = useState<number | null>(null);
  const [url, setUrl] = useState("");
  const [context, setContext] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pending = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => { if (modes.length && !modes.some((m) => m.key === mode)) setMode(modes[0].key); }, [modes, mode]);
  useEffect(() => { if (providers.length && !providers.includes(provider)) setProvider(providers[0]); }, [providers, provider]);
  useEffect(() => { setConfirmPaid(false); }, [mode, provider]);

  const cmd = modes.find((m) => m.key === mode);
  const site = websites.find((w) => w.id === websiteId);

  const runsQ = useListSalesRuns({ query: { queryKey: getListSalesRunsQueryKey(), refetchInterval: (q) => (q.state.data ?? []).some((r) => r.status === "running") ? 4000 : false } });
  const runs = useMemo(() => [...(runsQ.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [runsQ.data]);
  const activeId = selectedId ?? runs[0]?.id ?? "";
  const runQ = useGetSalesRun(activeId, { query: { enabled: !!activeId, queryKey: getGetSalesRunQueryKey(activeId), refetchInterval: (q) => q.state.data?.status === "running" ? 3000 : false } });
  const selected = runQ.data ?? runs.find((r) => r.id === activeId) ?? null;

  const prevStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (prevStatus.current === "running" && selected && selected.status !== "running") qc.invalidateQueries({ queryKey: getListSalesRunsQueryKey() });
    prevStatus.current = selected?.status;
  }, [selected, qc]);

  const createRun = useCreateSalesRun();
  const deleteRun = useDeleteSalesRun();

  const effectiveUrl = normalizeUrl(url) ?? (site ? normalizeUrl(site.domain) : null);
  const urlInvalid = url.trim() !== "" && !normalizeUrl(url);
  const problems: string[] = [];
  if (!cmd) problems.push("Choose a mode.");
  if (!target.trim()) problems.push("Enter the target company.");
  if (urlInvalid) problems.push("The URL is not a valid public http(s) address.");
  if (cmd?.requiresUrl && !effectiveUrl) problems.push("This research mode needs a website: pick a portfolio site or enter a public URL.");
  if (cmd && !cmd.requiresUrl && !effectiveUrl && context.trim().length < 20 && !["report", "report-pdf"].includes(mode)) problems.push("Without a URL, add at least 20 characters of seller, offer or prospect context.");
  if (!providers.includes(provider)) problems.push("No AI provider is available.");
  const ready = canRun && problems.length === 0;

  const submit = () => {
    if (!ready || !confirmPaid || createRun.isPending || !cmd) return;
    const payload = { mode, provider, target: target.trim().slice(0, 300), context: context.trim().slice(0, 12000), url: effectiveUrl, websiteId: websiteId ?? null, confirmPaid: true };
    const key = JSON.stringify(payload);
    const id = pending.current?.key === key ? pending.current.id : crypto.randomUUID();
    pending.current = { key, id };
    setLastError(null);
    createRun.mutate({ data: { id, ...payload } }, {
      onSuccess: (run) => {
        pending.current = null;
        setConfirmPaid(false);
        setSelectedId(run.id);
        qc.setQueryData(getGetSalesRunQueryKey(run.id), run);
        toast({ title: run.status === "failed" ? "Run failed" : "Run started", description: cmd.label });
      },
      onError: (e) => { const m = errorMessage(e); setLastError(`${m} Retrying the same request will not start a duplicate run.`); toast({ title: "Could not start run", description: m, variant: "destructive" }); },
      onSettled: () => qc.invalidateQueries({ queryKey: getListSalesRunsQueryKey() }),
    });
  };

  const modeLabel = (k: string) => modes.find((m) => m.key === k)?.label ?? k;

  const exportPdf = async (run: SalesRun) => {
    setPdfBusy(true);
    try {
      const blob = await downloadSalesPdf(run.id);
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href; a.download = `sales-${slug(run.target)}-${run.mode}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (e) { toast({ title: "PDF download failed", description: errorMessage(e), variant: "destructive" }); }
    finally { setPdfBusy(false); }
  };

  const confirmDelete = () => {
    const id = deleteId; setDeleteId(null);
    if (!id) return;
    deleteRun.mutate({ id }, {
      onSuccess: () => { if (selectedId === id) setSelectedId(null); qc.removeQueries({ queryKey: getGetSalesRunQueryKey(id) }); toast({ title: "Run deleted" }); },
      onError: (e) => toast({ title: "Delete failed", description: errorMessage(e), variant: "destructive" }),
      onSettled: () => qc.invalidateQueries({ queryKey: getListSalesRunsQueryKey() }),
    });
  };

  return (
    <div className="mx-auto max-w-7xl min-w-0 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary"><Briefcase className="h-3.5 w-3.5" aria-hidden /> Sales research workbench</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">AI Sales Team</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Research a prospect from its own public pages, then draft the outreach. Observed facts and AI-written drafts are kept visibly separate.</p>
        </div>
        <Link href="/skills" className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="link-skills">
          <FileCode2 className="h-4 w-4" aria-hidden /> Skills library (source package)
        </Link>
      </header>

      <p className="rounded border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        This sales skills package is adapted for the web. The original source scripts are preserved in the Skills library but are not automatically executed on this server. Website evidence is limited to the target's same-host homepage, about and contact pages; no LinkedIn or external search is available, so contacts are not exhaustively verified.
      </p>

      {configQ.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" aria-hidden />Sales configuration unavailable: {errorMessage(configQ.error)}</span>
          <Button size="sm" variant="outline" onClick={() => configQ.refetch()}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Retry</Button>
        </div>
      )}

      <div className="grid min-w-0 gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
        <section className="min-w-0 space-y-5" aria-label="New sales run">
          <div className="rounded-md border border-border bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground" id="mode-heading">Mode</h2>
            {configQ.isLoading ? (
              <div className="mt-3 grid grid-cols-2 gap-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
            ) : modes.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No modes are configured on the server.</p> : (
              <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="radiogroup" aria-labelledby="mode-heading">
                {modes.map((m) => (
                  <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} onClick={() => setMode(m.key)} data-testid={`button-mode-${m.key}`}
                    className={`min-w-0 rounded border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === m.key ? "border-primary bg-primary/10" : "border-border hover:border-primary/40"}`}>
                    <span className="flex items-center justify-between gap-1 text-sm font-medium"><span className="truncate">{m.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{m.calls} call{m.calls === 1 ? "" : "s"}</span></span>
                    <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{m.description}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {m.requiresUrl && <span className="rounded bg-muted px-1 font-mono text-[9px] uppercase">URL required</span>}
                      {DRAFT_MODES.has(m.key) && <span className="rounded bg-amber-500/15 px-1 font-mono text-[9px] uppercase text-amber-700 dark:text-amber-400">Draft only</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form className="space-y-4 rounded-md border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <fieldset disabled={!canRun || createRun.isPending} className="space-y-4">
              <div>
                <label htmlFor="sales-target" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Target company</label>
                <Input id="sales-target" className="mt-1.5" value={target} maxLength={300} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. Coastal Cart Rentals" data-testid="input-target" />
              </div>
              <div>
                <label htmlFor="sales-site" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Portfolio website (optional)</label>
                {websitesQ.isLoading ? <Skeleton className="mt-1.5 h-9" /> : (
                  <Select value={websiteId ? String(websiteId) : NONE} onValueChange={(v) => setWebsiteId(v === NONE ? null : Number(v))}>
                    <SelectTrigger id="sales-site" className="mt-1.5" data-testid="select-website"><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>None, external company</SelectItem>
                      {websites.map((w) => <SelectItem key={w.id} value={String(w.id)}>{w.domain}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                {websitesQ.isError && <p className="mt-1 text-xs text-destructive" role="alert">Could not load websites. <button type="button" className="underline" onClick={() => websitesQ.refetch()}>Retry</button></p>}
              </div>
              <div>
                <label htmlFor="sales-url" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Public website URL {cmd?.requiresUrl ? "(required unless a site is selected)" : "(optional)"}</label>
                <Input id="sales-url" className="mt-1.5" value={url} maxLength={2000} onChange={(e) => setUrl(e.target.value)} placeholder="https://prospect.example" aria-invalid={urlInvalid} data-testid="input-url" />
                <p className="mt-1 text-[11px] text-muted-foreground">Your own sites are optional. Any external public website is allowed and is not added to your assets. A URL entered here overrides the selected site.</p>
              </div>
              <div>
                <label htmlFor="sales-context" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Seller, offer and context</label>
                <Textarea id="sales-context" className="mt-1.5 min-h-[100px] text-sm" value={context} onChange={(e) => setContext(e.target.value.slice(0, 12000))} placeholder="Who you are, what you sell, and what you know about this prospect" data-testid="input-context" />
                <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">{context.length}/12000</p>
              </div>
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground" id="provider-heading">AI provider</span>
                <div className="mt-1.5 flex gap-1 rounded border border-border p-1" role="radiogroup" aria-labelledby="provider-heading">
                  {providers.length === 0 ? <span className="px-2 py-1 text-xs text-muted-foreground">None available</span> : providers.map((p) => (
                    <button key={p} type="button" role="radio" aria-checked={provider === p} onClick={() => setProvider(p)} data-testid={`button-provider-${p}`}
                      className={`flex-1 rounded px-2 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${provider === p ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{PROVIDER_LABELS[p] ?? p}</button>
                  ))}
                </div>
              </div>
            </fieldset>

            {cmd && DRAFT_MODES.has(cmd.key) && <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">Produces a draft for you to review and send yourself. Nothing is emailed automatically.</p>}

            {canRun ? (
              <div className="space-y-3">
                {problems.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground" aria-live="polite">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                <label className="flex items-start gap-2 rounded border border-border bg-background p-2.5 text-xs">
                  <input type="checkbox" className="mt-0.5" checked={confirmPaid} onChange={(e) => setConfirmPaid(e.target.checked)} disabled={!ready || createRun.isPending} data-testid="checkbox-confirm-paid" />
                  <span>I understand this run uses paid AI provider credits ({PROVIDER_LABELS[provider]}): {cmd?.calls ?? 1} AI call{cmd?.calls === 1 ? "" : "s"}{cmd?.key === "prospect" ? " (5 specialist reviews plus 1 consolidation)" : ""}. Charges depend on provider usage. This confirmation applies to this run only. PDF export later uses no additional AI calls.</span>
                </label>
                <Button type="submit" className="w-full" disabled={!ready || !confirmPaid || createRun.isPending} data-testid="button-start-run">
                  {createRun.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting</> : <><ShieldCheck className="mr-2 h-4 w-4" />Start {cmd?.label ?? "run"}</>}
                </Button>
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden />Read-only. Analysts and admins can start sales runs; you can view your own history.</p>
            )}
            <div aria-live="assertive">{lastError && <p role="alert" className="flex gap-2 rounded border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />{lastError}</p>}</div>
          </form>
        </section>

        <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_260px]" aria-label="Reports">
          <div className="order-2 min-w-0 xl:order-1">
            {runsQ.isLoading ? (
              <div className="space-y-3 rounded-md border border-border bg-card p-5"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-full" /><Skeleton className="h-40 w-full" /></div>
            ) : runsQ.isError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                <span>Could not load run history: {errorMessage(runsQ.error)}</span><Button size="sm" variant="outline" onClick={() => runsQ.refetch()}>Retry</Button>
              </div>
            ) : !selected ? (
              <div className="rounded-md border border-dashed border-border bg-card px-6 py-14 text-center">
                <Globe className="mx-auto h-8 w-8 text-primary/60" aria-hidden />
                <p className="mt-3 font-medium">No sales runs yet</p>
                <p className="mt-1 text-sm text-muted-foreground">Start with a research mode on a prospect's public website.</p>
              </div>
            ) : (
              <article className="min-w-0 rounded-md border border-border bg-card" data-testid="panel-report">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><StatusBadge status={selected.status} /><span className="font-mono text-[11px] text-muted-foreground">{modeLabel(selected.mode)} · {PROVIDER_LABELS[selected.provider] ?? selected.provider} · {fmtDate(selected.createdAt)}</span></div>
                    <h2 className="mt-1 break-words text-lg font-semibold">{selected.target}</h2>
                    {selected.url && <p className="break-all text-xs text-muted-foreground">{selected.url}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selected.status === "completed" && selected.report && <>
                      <Button size="sm" variant="outline" onClick={() => downloadText(`sales-${slug(selected.target)}-${selected.mode}.md`, selected.report ?? "")} data-testid="button-download-md"><FileText className="mr-1.5 h-3.5 w-3.5" />Markdown</Button>
                      <Button size="sm" variant={selected.mode === "report-pdf" ? "default" : "outline"} disabled={pdfBusy} onClick={() => exportPdf(selected)} data-testid="button-download-pdf"><Download className="mr-1.5 h-3.5 w-3.5" />{pdfBusy ? "Preparing" : "PDF"}</Button>
                    </>}
                    {canRun && <Button size="sm" variant="ghost" className="text-destructive" disabled={selected.status === "running" || deleteRun.isPending} onClick={() => setDeleteId(selected.id)} aria-label="Delete this run" data-testid="button-delete-run"><Trash2 className="h-3.5 w-3.5" /></Button>}
                  </div>
                </div>
                <div aria-live="polite" className="px-4 pt-3">
                  {selected.status === "running" && <p className="flex items-center gap-2 rounded border border-primary/30 bg-primary/5 p-2.5 text-sm"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />{selected.progress || "Working"}</p>}
                  {selected.status === "failed" && <p role="alert" className="flex gap-2 rounded border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />{selected.error || "The run failed."}</p>}
                </div>
                <div className="p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Source evidence (observed facts)</h3>
                  {selected.evidence.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">No website pages were fetched for this run. Everything below is based on the context you supplied.</p> : (
                    <ul className="mt-2 space-y-1">{selected.evidence.map((ev) => (
                      <li key={ev.url} className="flex min-w-0 items-center gap-2 text-xs">
                        {ev.status === "observed" ? <CircleCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : <CircleSlash className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                        <span className="font-mono text-[10px] uppercase">{ev.status}</span><span className="truncate text-muted-foreground" title={ev.url}>{ev.url}</span>
                      </li>))}</ul>
                  )}
                </div>
                {selected.report && (
                  <div className="border-t border-border p-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{DRAFT_MODES.has(selected.mode) ? "AI draft, review before use" : "AI analysis"}</h3>
                    <div className="min-w-0 overflow-x-auto break-words text-sm"><Markdown source={selected.report} /></div>
                  </div>
                )}
              </article>
            )}
          </div>
          <aside className="order-1 min-w-0 rounded-md border border-border bg-card xl:order-2">
            <h3 className="flex items-center gap-2 border-b border-border px-3 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><History className="h-3.5 w-3.5" aria-hidden />My history · {runs.length}</h3>
            <p className="border-b border-border px-3 py-2 text-[11px] text-muted-foreground">Stored run history is private to you.</p>
            {runsQ.isLoading ? <div className="space-y-2 p-3"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
              : runs.length === 0 ? <p className="px-3 py-4 text-xs text-muted-foreground">Nothing yet.</p>
              : <ul className="max-h-[560px] overflow-auto">{runs.map((r) => (
                  <li key={r.id}><button type="button" onClick={() => setSelectedId(r.id)} aria-current={r.id === activeId} data-testid={`button-run-${r.id}`}
                    className={`block w-full border-b border-border px-3 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${r.id === activeId ? "bg-primary/10" : "hover:bg-muted"}`}>
                    <span className="flex items-center justify-between gap-2"><span className="truncate font-medium">{r.target}</span><StatusBadge status={r.status} /></span>
                    <span className="mt-0.5 block truncate text-muted-foreground">{modeLabel(r.mode)} · {fmtDate(r.createdAt)}</span>
                  </button></li>))}</ul>}
          </aside>
        </section>
      </div>

      <AlertDialog open={!!deleteId} onOpenChange={(o) => { if (!o) setDeleteId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this run?</AlertDialogTitle>
            <AlertDialogDescription>The saved report and evidence list will be permanently removed from your history.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={confirmDelete} data-testid="button-confirm-delete">Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
