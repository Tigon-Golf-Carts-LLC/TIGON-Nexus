import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch, Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe, useListWebsites, useGetGeoConfig, useListGeoRuns, useCreateGeoRun,
  getListGeoRunsQueryKey, getGetGeoConfigQueryKey,
} from "@workspace/api-client-react";
import { Orbit, Play, Globe, AlertTriangle, RefreshCw, History, Lock, FileCode2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { CostConfirmDialog, PendingStrip, ReportPanel, RunHistory } from "@/components/geo/GeoParts";
import { toConfig, toRun, list, errorMessage, modeLabel, PROVIDER_LABELS, type GeoProviderId } from "@/lib/geo";

const MODE_HINTS: Record<string, string> = {
  audit: "Every check, one consolidated report", quick: "Fast read on AI visibility",
  citability: "How quotable your pages are", crawlers: "GPTBot, ClaudeBot, PerplexityBot access",
  llmstxt: "Generate or grade llms.txt", brands: "Brand mentions across sources",
  platforms: "ChatGPT, Perplexity, Gemini readiness", schema: "Structured data coverage",
  technical: "Rendering, speed, indexability", content: "E-E-A-T and answer-shaped content",
  report: "Client-ready markdown report", "report-pdf": "Charted PDF from measured evidence (direct Claude execution)",
  compare: "Benchmark versus competitors", proposal: "Scoped service proposal", prospect: "Prospect brief",
};

export default function GeoTool() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const canRun = me?.role === "admin" || me?.role === "analyst";

  const websiteId = useMemo(() => {
    const n = Number(new URLSearchParams(search).get("websiteId"));
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [search]);

  const websitesQ = useListWebsites();
  const websites = useMemo(() => websitesQ.data ?? [], [websitesQ.data]);
  const site = websites.find((w) => w.id === websiteId);
  const targetUrl = new URLSearchParams(search).get("targetUrl") || "";
  const [urlInput, setUrlInput] = useState(targetUrl);
  const runFilter = websiteId ? { websiteId } : { targetUrl };

  const configQ = useGetGeoConfig();
  const config = useMemo(() => toConfig(configQ.data), [configQ.data]);
  const modes = useMemo(() => (config?.modes ?? []).filter((m) => m !== "skill"), [config]);

  const runsQ = useListGeoRuns(runFilter, {
    query: { enabled: !!websiteId || !!targetUrl, queryKey: getListGeoRunsQueryKey(runFilter) },
  });
  const runs = useMemo(
    () => list(runsQ.data, toRun).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [runsQ.data],
  );

  const [mode, setMode] = useState("audit");
  const [provider, setProvider] = useState<GeoProviderId>("claude");
  const [instructions, setInstructions] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [externalSearch, setExternalSearch] = useState(false);
  const externalEnabled = externalSearch && !!config?.externalSearch?.available && !!config.externalSearch.modes.includes(mode);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  useEffect(() => {
    if (modes.length && !modes.includes(mode)) setMode(modes[0]);
  }, [modes, mode]);
  useEffect(() => {
    const avail = config?.providers.filter((p) => p.available) ?? [];
    if (avail.length && !avail.some((p) => p.id === provider)) setProvider(avail[0].id);
  }, [config, provider]);
  useEffect(() => { setSelectedRunId(null); setLastError(null); }, [websiteId]);

  const createRun = useCreateGeoRun();
  const selected = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;
  const providerOk = config?.providers.find((p) => p.id === provider)?.available ?? false;
  const commandUrl = site?.domain
    ? (/^https?:\/\//i.test(site.domain) ? site.domain : `https://${site.domain}`)
    : targetUrl;
  const commandFor = (selectedMode: string) =>
    `/geo ${selectedMode}${selectedMode === "report-pdf" ? "" : ` ${commandUrl}`}`;
  const startCommand = (selectedMode: string) => {
    if (!canRun || createRun.isPending) return;
    if (selectedMode === "report-pdf" && !config?.scriptExecutionAvailable) {
      toast({ title: "Charted PDF unavailable", description: "An administrator must configure a valid direct Anthropic credential. Text-provider access alone cannot generate this PDF.", variant: "destructive" });
      return;
    }
    if (!commandUrl || (selectedMode !== "report-pdf" && !providerOk)) {
      toast({ title: "Choose a website and an available AI provider first", variant: "destructive" });
      return;
    }
    setMode(selectedMode);
    setLastError(null);
    setConfirmOpen(true);
  };

  const execute = () => {
    if (!websiteId && !targetUrl) return;
    setConfirmOpen(false);
    setLastError(null);
    createRun.mutate(
      { data: { ...runFilter, mode, provider: mode === "report-pdf" ? "claude" : provider, instructions: instructions.trim() || undefined, confirmCost: true, confirmExternalSearchCost: externalEnabled } },
      {
        onSuccess: (res) => {
          const run = toRun(res);
          if (run) setSelectedRunId(run.id);
          toast({ title: run?.status === "failed" ? "Run finished with errors" : "GEO run complete", description: modeLabel(mode) });
        },
        onError: (e) => {
          const msg = errorMessage(e);
          setLastError(msg);
          toast({ title: "GEO run failed", description: msg, variant: "destructive" });
        },
        onSettled: () => { qc.invalidateQueries({ queryKey: getListGeoRunsQueryKey(runFilter) }); },
      },
    );
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary">
            <Orbit className="h-3.5 w-3.5" /> Generative engine optimization
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">GEO Tool</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Audit how AI answer engines read, cite and recommend each storefront — next to your existing SEO data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/skills" className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 text-sm hover:bg-muted">
            <FileCode2 className="h-4 w-4" /> Skills library
          </Link>
          <div className="w-72">
            {websitesQ.isLoading ? <Skeleton className="h-9 w-full" /> : (
              <Select
                value={websiteId ? String(websiteId) : undefined}
                onValueChange={(v) => setLocation(`/geo?websiteId=${v}`)}
              >
                <SelectTrigger><SelectValue placeholder="Select a website" /></SelectTrigger>
                <SelectContent>
                  {websites.map((w) => <SelectItem key={w.id} value={String(w.id)}>{w.domain}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </div>
          <form className="flex gap-2" onSubmit={(e) => {
            e.preventDefault();
            try {
              const url = new URL(/^https?:\/\//i.test(urlInput.trim()) ? urlInput.trim() : `https://${urlInput.trim()}`);
              if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".") || url.username || url.password) throw new Error();
              setLocation(`/geo?targetUrl=${encodeURIComponent(url.href)}`);
              setSelectedRunId(null); setLastError(null);
            } catch { toast({ title: "Enter a valid public website URL", variant: "destructive" }); }
          }}>
            <Input aria-label="Scan any website URL" placeholder="Or enter any website URL" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} required className="w-60" />
            <Button type="submit" variant="outline" disabled={createRun.isPending}>Use URL</Button>
          </form>
          {targetUrl && <p className="w-full text-sm text-muted-foreground">External scan: {targetUrl} — not added to your assets.</p>}
        </div>
      </header>

      {(configQ.isError || websitesQ.isError) && (
        <div className="flex flex-wrap items-center justify-between gap-y-2 gap-3 rounded border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />
            {configQ.isError ? `GEO configuration unavailable: ${errorMessage(configQ.error)}` : "Could not load websites."}
          </span>
          <Button size="sm" variant="outline" onClick={() => {
            qc.invalidateQueries({ queryKey: getGetGeoConfigQueryKey() });
            websitesQ.refetch();
          }}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Retry</Button>
        </div>
      )}

      {!websiteId && !targetUrl ? (
        <div className="flex flex-col items-center rounded-md border border-dashed border-border bg-card px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10"><Globe className="h-6 w-6 text-primary" /></div>
          <h2 className="mt-4 text-lg font-semibold">Pick a storefront to audit</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Every GEO run is scoped to one website. Choose one above, or launch from the GEO button on any Digital Assets row.
          </p>
        </div>
      ) : websiteId && websitesQ.isSuccess && !site ? (
        <div className="rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">Website #{websiteId} was not found in your portfolio.</div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <section className="space-y-5">
            <div className="rounded-md border border-border bg-card p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Mode</h2>
              <p className="mt-2 text-xs text-muted-foreground">Click a command to run it for this website. Confirm the cost to start.</p>
              {configQ.isLoading ? (
                <div className="mt-3 grid grid-cols-2 gap-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
              ) : modes.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No modes are configured on the server.</p>
              ) : (
                <div className="mt-3 grid grid-cols-2 gap-1.5">
                  {modes.map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={!canRun || createRun.isPending || (m !== "report-pdf" && !providerOk)}
                      onClick={() => startCommand(m)}
                      title={`Run ${commandFor(m)}`}
                      aria-label={`Run ${commandFor(m)}`}
                      className={`rounded border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${mode === m ? "border-primary bg-primary/10" : "border-border hover:border-primary/40"}`}
                    >
                      <span className="block text-sm font-medium">{modeLabel(m)}</span>
                      <code className="my-1 block text-[10px] text-primary">/geo {m}</code>
                      <span className="block text-[11px] leading-tight text-muted-foreground">{MODE_HINTS[m] ?? m}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-3 rounded border border-border bg-background p-2 text-xs">
                <code className="break-all text-primary">{commandFor(mode)}</code>
                <p className="mt-2 text-muted-foreground">Runs inside Nexus, not a Claude Code terminal. Full audit runs the toolkit’s five specialist reviews in parallel, followed by a combined report. Report (PDF) is currently print-to-PDF; the toolkit’s charted PDF generator still requires working hosted execution.</p>
              </div>
            </div>

            <div className="space-y-4 rounded-md border border-border bg-card p-4">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Provider</h2>
                <div className="mt-2 flex gap-1 rounded border border-border p-1">
                  {(config?.providers ?? []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!p.available || !canRun || createRun.isPending}
                      onClick={() => setProvider(p.id)}
                      title={p.available ? undefined : "Not configured"}
                      className={`flex-1 rounded px-2 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${provider === p.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                    >
                      {PROVIDER_LABELS[p.id] ?? p.id}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Analyst notes (optional)</h2>
                <Textarea
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value.slice(0, 10000))}
                  disabled={!canRun || createRun.isPending}
                  placeholder="e.g. Focus on lifted 6-seater pages and Florida dealer locations"
                  className="mt-2 min-h-[88px] text-sm"
                />
                <p className="mt-1 text-right font-mono text-[10px] text-muted-foreground">{instructions.length}/10000</p>
              </div>
              {canRun ? (
                <div className="space-y-3">
                {config?.externalSearch?.modes.includes(mode) && <label className="flex items-start gap-2 text-xs">
                  <input type="checkbox" checked={externalSearch} onChange={(e) => setExternalSearch(e.target.checked)} disabled={!config.externalSearch.available || createRun.isPending} />
                  <span>Include live external searches for {site?.displayName || site?.domain}: up to {config.externalSearch.maxQueries} queries, estimated ${config.externalSearch.estimatedCostUsd.toFixed(2)} additional DataForSEO cost. Google AI Overview citations only; other AI products remain untested.
                    {!config.externalSearch.available && <strong className="mt-1 block">Unavailable: DataForSEO is not configured. No external search charges.</strong>}
                  </span>
                </label>}
                {mode === "report-pdf" && <p className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                  {config?.scriptExecutionAvailable
                    ? "Charted PDF uses direct Anthropic hosted execution, not the selected text provider. Credential access and ReportLab availability are verified during the run; a configured key does not guarantee access."
                    : "Charted PDF unavailable: an administrator must configure a valid direct Anthropic credential."}
                  {" "}Charts show measured markup presence in fetched pages, not inferred GEO or AI citation scores. Assigned analysis skills and free-text instructions do not alter these measurements.
                </p>}
                <Button
                  className="w-full"
                  disabled={createRun.isPending || (mode !== "report-pdf" && !providerOk) || !modes.includes(mode)}
                  onClick={() => startCommand(mode)}
                >
                  <Play className="mr-2 h-4 w-4" />
                  {createRun.isPending ? "Running…" : `Run ${modeLabel(mode)}`}
                </Button>
                </div>
              ) : (
                <p className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-xs text-muted-foreground">
                  <Lock className="h-3.5 w-3.5" /> Read-only. Analysts and admins can start GEO runs.
                </p>
              )}
            </div>
          </section>

          <section className="min-w-0 space-y-4">
            {createRun.isPending && <PendingStrip label={`${modeLabel(mode)} on ${site?.domain ?? "site"}`} />}
            {lastError && !createRun.isPending && (
              <div className="flex gap-2 rounded border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{lastError}</span>
              </div>
            )}
            <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
              <div className="min-w-0 order-2 xl:order-1">
                {runsQ.isLoading ? (
                  <div className="space-y-3 rounded-md border border-border bg-card p-5">
                    <Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-40 w-full" />
                  </div>
                ) : runsQ.isError ? (
                  <div className="flex flex-wrap items-center justify-between gap-y-2 rounded border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    <span>Could not load run history: {errorMessage(runsQ.error)}</span>
                    <Button size="sm" variant="outline" onClick={() => runsQ.refetch()}>Retry</Button>
                  </div>
                ) : selected ? (
                  <ReportPanel run={selected} domain={site?.domain ?? targetUrl} />
                ) : (
                  <div className="rounded-md border border-dashed border-border bg-card px-6 py-14 text-center">
                    <Orbit className="mx-auto h-8 w-8 text-primary/60" />
                    <p className="mt-3 font-medium">No GEO runs for {site?.domain} yet</p>
                    <p className="mt-1 text-sm text-muted-foreground">Start with a Quick scan to see where AI engines stand on this site.</p>
                  </div>
                )}
              </div>
              <aside className="order-1 rounded-md border border-border bg-card xl:order-2">
                <h3 className="flex items-center gap-2 border-b border-border px-3 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <History className="h-3.5 w-3.5" /> History · {runs.length}
                </h3>
                {runsQ.isLoading ? <div className="space-y-2 p-3"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
                  : runs.length === 0 ? <p className="px-3 py-4 text-xs text-muted-foreground">Nothing yet.</p>
                  : <div className="max-h-[560px] overflow-auto"><RunHistory runs={runs} selectedId={selected?.id ?? null} onSelect={setSelectedRunId} /></div>}
              </aside>
            </div>
          </section>
        </div>
      )}

      <CostConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={execute}
        isScript={mode === "report-pdf"}
        provider={mode === "report-pdf" ? "claude" : provider}
        summary={`${commandFor(mode)} — ${modeLabel(mode)} on ${site?.domain ?? targetUrl} using ${mode === "report-pdf" ? "direct Anthropic hosted execution (requires ReportLab)" : PROVIDER_LABELS[provider]}. ${mode === "audit" ? "Full audit makes six AI requests: five parallel specialist reviews and one combined report. " : ""}${externalEnabled ? `External searches: up to ${config?.externalSearch?.maxQueries} queries, estimated $${config?.externalSearch?.estimatedCostUsd.toFixed(2)} additional DataForSEO charges, plus AI report charges. No automatic retries. Actual provider costs will be saved with the report.` : "No paid external searches."}`}
      />
    </div>
  );
}
