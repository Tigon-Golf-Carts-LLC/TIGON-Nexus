import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe, useListWebsites, useGetGeoConfig, useListNexusSkills, useGetNexusSkill, useCreateNexusSkill,
  useUpdateNexusSkill, useDeleteNexusSkill, useCreateGeoRun, useListGeoRuns,
  getListNexusSkillsQueryKey, getGetNexusSkillQueryKey, getListGeoRunsQueryKey, getNexusSkill,
} from "@workspace/api-client-react";
import {
  FileCode2, Upload, Download, Trash2, Eye, Plus, X, Play, Lock, AlertTriangle, FileText, BookOpen, RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { CostConfirmDialog, PendingStrip, ReportPanel } from "@/components/geo/GeoParts";
import { ToolkitBrand } from "@/components/geo/ToolkitBrand";
import {
  toConfig, toSkill, toSkillDetail, toRun, list, errorMessage, downloadText, fmtDate, PROVIDER_LABELS,
  ALLOWED_EXT, MAX_SKILL_BYTES, type GeoConfig, type NexusSkill, type SkillAssignment, type GeoProviderId, type GeoRun,
} from "@/lib/geo";

const KIND_STYLE: Record<NexusSkill["kind"], { cls: string; icon: typeof FileText; label: string }> = {
  instruction: { cls: "border-primary/40 text-primary", icon: FileText, label: "Instruction" },
  script: { cls: "border-amber-500/50 text-amber-700 dark:text-amber-300", icon: FileCode2, label: "Script" },
  reference: { cls: "border-border text-muted-foreground", icon: BookOpen, label: "Reference" },
};

function programLabel(config: GeoConfig | null, program: string) {
  return config?.programs.find((p) => p.program === program)?.label ?? program;
}

function AssignmentEditor({
  config, value, onChange, disabled,
}: { config: GeoConfig | null; value: SkillAssignment[]; onChange: (v: SkillAssignment[]) => void; disabled?: boolean }) {
  const [program, setProgram] = useState("");
  const [section, setSection] = useState("");
  const sections = config?.programs.find((p) => p.program === program)?.sections ?? [];
  const add = () => {
    if (!program || !section || value.some((a) => a.program === program && a.section === section)) return;
    onChange([...value, { program, section }]);
    setSection("");
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 && <span className="text-xs text-muted-foreground">Unassigned — not used by any program.</span>}
        {value.map((a) => (
          <span key={`${a.program}:${a.section}`} className="inline-flex items-center gap-1 rounded border border-border bg-muted/50 px-2 py-0.5 text-xs">
            <span className="font-medium">{programLabel(config, a.program)}</span>
            <span className="text-muted-foreground">/ {a.section}</span>
            {!disabled && (
              <button type="button" aria-label="Remove assignment" onClick={() => onChange(value.filter((x) => x !== a))} className="ml-0.5 text-muted-foreground hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
      </div>
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <Select value={program || undefined} onValueChange={(v) => { setProgram(v); setSection(""); }}>
            <SelectTrigger className="h-8 w-44 text-xs"><SelectValue placeholder="Program" /></SelectTrigger>
            <SelectContent>{(config?.programs ?? []).map((p) => <SelectItem key={p.program} value={p.program}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={section || undefined} onValueChange={setSection} disabled={!program}>
            <SelectTrigger className="h-8 w-44 text-xs"><SelectValue placeholder="Section" /></SelectTrigger>
            <SelectContent>{sections.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
          <Button type="button" size="sm" variant="outline" className="h-8" disabled={!program || !section} onClick={add}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add
          </Button>
        </div>
      )}
    </div>
  );
}

function UploadDialog({ open, onOpenChange, config }: { open: boolean; onOpenChange: (o: boolean) => void; config: GeoConfig | null }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [filename, setFilename] = useState("");
  const [content, setContent] = useState("");
  const [assignments, setAssignments] = useState<SkillAssignment[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateNexusSkill();

  const reset = () => { setName(""); setFilename(""); setContent(""); setAssignments([]); setErr(null); if (fileRef.current) fileRef.current.value = ""; };

  const onFile = async (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) { setErr(`Unsupported file type. Allowed: ${ALLOWED_EXT.join(" ")}`); return; }
    const text = await f.text();
    if (new Blob([text]).size > MAX_SKILL_BYTES) { setErr("File exceeds 200 KB."); return; }
    setFilename(f.name);
    setContent(text);
    if (!name) setName(f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
  };

  const submit = () => {
    create.mutate(
      { data: { name: name.trim(), filename, content, assignments } },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: getListNexusSkillsQueryKey() });
          toast({ title: "Skill uploaded", description: filename });
          reset();
          onOpenChange(false);
        },
        onError: (e) => setErr(errorMessage(e)),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Upload skill file</DialogTitle>
          <DialogDescription>Text files only: {ALLOWED_EXT.join(" ")} · max 200 KB. Kind is detected by the server.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center gap-1 rounded-md border border-dashed border-border px-4 py-6 text-center hover:border-primary/50">
            <Upload className="h-5 w-5 text-primary" />
            <span className="text-sm font-medium">{filename || "Choose a file"}</span>
            {content && <span className="font-mono text-[11px] text-muted-foreground">{(new Blob([content]).size / 1024).toFixed(1)} KB</span>}
            <input ref={fileRef} type="file" accept={ALLOWED_EXT.join(",")} className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="skill-name">Display name</Label>
            <Input id="skill-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Citability rubric" />
          </div>
          <div className="space-y-1.5">
            <Label>Assignments</Label>
            <AssignmentEditor config={config} value={assignments} onChange={setAssignments} />
          </div>
          {err && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" />{err}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!name.trim() || !filename || !content || create.isPending} onClick={submit}>
            {create.isPending ? "Uploading…" : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SkillSheet({
  skillId, onClose, config, isAdmin,
}: { skillId: number | null; onClose: () => void; config: GeoConfig | null; isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useGetNexusSkill(skillId ?? 0, { query: { enabled: !!skillId, queryKey: getGetNexusSkillQueryKey(skillId ?? 0) } });
  const skill = useMemo(() => toSkillDetail(q.data), [q.data]);
  const update = useUpdateNexusSkill();
  const [nameDraft, setNameDraft] = useState<string | null>(null);

  const patch = (data: { name?: string; enabled?: boolean; assignments?: SkillAssignment[] }) => {
    if (!skillId) return;
    update.mutate({ id: skillId, data }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListNexusSkillsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetNexusSkillQueryKey(skillId) });
        setNameDraft(null);
      },
      onError: (e) => toast({ title: "Update failed", description: errorMessage(e), variant: "destructive" }),
    });
  };

  return (
    <Sheet open={!!skillId} onOpenChange={(o) => { if (!o) { setNameDraft(null); onClose(); } }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{skill?.name ?? "Skill"}</SheetTitle>
          <SheetDescription className="font-mono text-xs">{skill?.filename}</SheetDescription>
        </SheetHeader>
        {q.isLoading ? (
          <div className="mt-6 space-y-3"><Skeleton className="h-8" /><Skeleton className="h-64" /></div>
        ) : q.isError || !skill ? (
          <div className="mt-6 flex items-center justify-between rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <span>Could not load skill.</span><Button size="sm" variant="outline" onClick={() => q.refetch()}>Retry</Button>
          </div>
        ) : (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={KIND_STYLE[skill.kind].cls}>{KIND_STYLE[skill.kind].label}</Badge>
              {skill.bundledKey && <Badge variant="outline">Bundled</Badge>}
              <span className="font-mono text-[11px] text-muted-foreground">added {fmtDate(skill.createdAt)}</span>
              <div className="ml-auto flex items-center gap-2">
                <Label htmlFor="sheet-enabled" className="text-xs">Enabled</Label>
                <Switch id="sheet-enabled" checked={skill.enabled} disabled={!isAdmin || update.isPending} onCheckedChange={(v) => patch({ enabled: v })} />
              </div>
            </div>
            {isAdmin && (
              <div className="flex gap-2">
                <Input value={nameDraft ?? skill.name} onChange={(e) => setNameDraft(e.target.value)} />
                <Button variant="outline" disabled={!nameDraft?.trim() || nameDraft === skill.name || update.isPending} onClick={() => patch({ name: nameDraft?.trim() })}>Rename</Button>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Program assignments</Label>
              <AssignmentEditor config={config} value={skill.assignments} disabled={!isAdmin || update.isPending} onChange={(a) => patch({ assignments: a })} />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-y-2">
                <Label>Content</Label>
                <Button size="sm" variant="ghost" onClick={() => downloadText(skill.filename || `skill-${skill.id}.txt`, skill.content, "text/plain")}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />Download
                </Button>
              </div>
              <pre className="max-h-[50vh] overflow-auto rounded border border-border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">{skill.content}</pre>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Workbench({ skills, config, isAdmin }: { skills: NexusSkill[]; config: GeoConfig | null; isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const websitesQ = useListWebsites();
  const websites = useMemo(() => websitesQ.data ?? [], [websitesQ.data]);
  const runnable = skills.filter((s) => s.kind !== "reference" && s.enabled);
  const [skillId, setSkillId] = useState<number | null>(null);
  const [websiteId, setWebsiteId] = useState<number | null>(null);
  const [provider, setProvider] = useState<GeoProviderId>("claude");
  const [instructions, setInstructions] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<GeoRun | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = useCreateGeoRun();

  const skill = runnable.find((s) => s.id === skillId) ?? null;
  const isScript = skill?.kind === "script";
  const scriptBlocked = isScript && (!config?.scriptExecutionAvailable || skill?.executionSupport?.status === "unsupported");
  const site = websites.find((w) => w.id === websiteId);
  const providerOk = isScript || (config?.providers.find((p) => p.id === provider)?.available ?? false);

  const historyQ = useListGeoRuns(websiteId ? { websiteId } : undefined, {
    query: { enabled: !!websiteId, queryKey: getListGeoRunsQueryKey(websiteId ? { websiteId } : undefined) },
  });
  const skillRuns = useMemo(
    () => list(historyQ.data, toRun).filter((r) => r.mode === "skill").sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [historyQ.data],
  );

  const execute = () => {
    if (!skill || !websiteId) return;
    setConfirm(false);
    setErr(null);
    run.mutate(
      { data: { websiteId, mode: "skill", provider: isScript ? "claude" : provider, skillId: skill.id, instructions: instructions.trim() || undefined, confirmCost: true } },
      {
        onSuccess: (res) => { setResult(toRun(res)); toast({ title: "Skill run finished", description: skill.name }); },
        onError: (e) => { const m = errorMessage(e); setErr(m); toast({ title: "Skill run failed", description: m, variant: "destructive" }); },
        onSettled: () => qc.invalidateQueries({ queryKey: getListGeoRunsQueryKey({ websiteId }) }),
      },
    );
  };

  const shown = result && result.websiteId === websiteId ? result : null;

  return (
    <section className="rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Workbench</h2>
          <p className="text-xs text-muted-foreground">Run one enabled instruction or script against a website.</p>
        </div>
        {!isAdmin && <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" />Admin only</span>}
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Skill</Label>
          <Select value={skillId ? String(skillId) : undefined} onValueChange={(v) => setSkillId(Number(v))} disabled={!isAdmin || run.isPending}>
            <SelectTrigger><SelectValue placeholder={runnable.length ? "Select a skill" : "No runnable skills"} /></SelectTrigger>
            <SelectContent>{runnable.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name} · {KIND_STYLE[s.kind].label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Website</Label>
          <Select value={websiteId ? String(websiteId) : undefined} onValueChange={(v) => { setWebsiteId(Number(v)); setResult(null); }} disabled={!isAdmin || run.isPending}>
            <SelectTrigger><SelectValue placeholder={websitesQ.isLoading ? "Loading…" : "Select a website"} /></SelectTrigger>
            <SelectContent>{websites.map((w) => <SelectItem key={w.id} value={String(w.id)}>{w.domain}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Provider</Label>
          {isScript ? (
            <p className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">Scripts always run with Claude (billed directly to Anthropic).</p>
          ) : (
            <Select value={provider} onValueChange={(v) => setProvider(v as GeoProviderId)} disabled={!isAdmin || run.isPending}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(config?.providers ?? []).map((p) => <SelectItem key={p.id} value={p.id} disabled={!p.available}>{PROVIDER_LABELS[p.id] ?? p.id}{!p.available && " (unavailable)"}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Instructions (optional)</Label>
          <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value.slice(0, 10000))} disabled={!isAdmin || run.isPending} className="min-h-[40px] text-sm" placeholder="Extra context for this run" />
        </div>
      </div>
      <div className="space-y-3 border-t border-border px-4 py-3">
        {scriptBlocked && (
          <p className="flex items-center gap-2 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5" />{skill?.executionSupport?.status === "unsupported" ? skill.executionSupport.reason : "Script execution is not available on this server."}</p>
        )}
        {isScript && !scriptBlocked && (
          <p className="text-xs text-muted-foreground">{skill?.executionSupport?.reason ?? "Hosted sandbox: no internet, preinstalled dependencies only. Execution may fail."} Generated files are saved with the run for download.</p>
        )}
        <div className="flex justify-end">
          <Button disabled={!isAdmin || !skill || !websiteId || run.isPending || scriptBlocked || !providerOk} onClick={() => setConfirm(true)}>
            <Play className="mr-2 h-4 w-4" />{run.isPending ? "Running…" : "Run skill"}
          </Button>
        </div>
        {run.isPending && <PendingStrip label={`${skill?.name ?? "Skill"} on ${site?.domain ?? "site"}`} />}
        {err && !run.isPending && <p className="rounded border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
        {shown && <ReportPanel run={shown} domain={site?.domain} />}
        {websiteId && !shown && skillRuns.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Previous skill runs on {site?.domain}</p>
            <div className="flex flex-wrap gap-1.5">
              {skillRuns.slice(0, 8).map((r) => (
                <button key={r.id} type="button" onClick={() => setResult(r)} className="rounded border border-border px-2 py-1 font-mono text-[11px] hover:border-primary/50">
                  #{r.id} · {r.status} · {fmtDate(r.createdAt)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <CostConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        onConfirm={execute}
        isScript={!!isScript}
        provider={isScript ? "claude" : provider}
        summary={`Run "${skill?.name ?? ""}" against ${site?.domain ?? "selected site"}.`}
      />
    </section>
  );
}

export default function Skills() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const configQ = useGetGeoConfig();
  const config = useMemo(() => toConfig(configQ.data), [configQ.data]);
  const skillsQ = useListNexusSkills();
  const skills = useMemo(() => list(skillsQ.data, toSkill), [skillsQ.data]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewId, setViewId] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<NexusSkill | null>(null);
  const [filter, setFilter] = useState("");
  const update = useUpdateNexusSkill();
  const del = useDeleteNexusSkill();

  const filtered = skills.filter((s) => !filter || `${s.name} ${s.filename}`.toLowerCase().includes(filter.toLowerCase()));

  const toggle = (s: NexusSkill, enabled: boolean) =>
    update.mutate({ id: s.id, data: { enabled } }, {
      onSuccess: () => { qc.invalidateQueries({ queryKey: getListNexusSkillsQueryKey() }); qc.invalidateQueries({ queryKey: getGetNexusSkillQueryKey(s.id) }); },
      onError: (e) => toast({ title: "Update failed", description: errorMessage(e), variant: "destructive" }),
    });

  const download = async (s: NexusSkill) => {
    try {
      const data = await qc.fetchQuery({
        queryKey: getGetNexusSkillQueryKey(s.id),
        queryFn: () => getNexusSkill(s.id),
      });
      const d = toSkillDetail(data);
      if (d) downloadText(d.filename || `skill-${d.id}.txt`, d.content, "text/plain");
    } catch (e) {
      toast({ title: "Download failed", description: errorMessage(e), variant: "destructive" });
    }
  };

  const confirmDelete = () => {
    if (!toDelete) return;
    const s = toDelete;
    del.mutate({ id: s.id }, {
      onSuccess: () => { qc.invalidateQueries({ queryKey: getListNexusSkillsQueryKey() }); toast({ title: "Skill deleted", description: s.name }); setToDelete(null); },
      onError: (e) => toast({ title: "Delete failed", description: errorMessage(e), variant: "destructive" }),
    });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary"><FileCode2 className="h-3.5 w-3.5" /> AI instruction library</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">Skills</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Instructions, executable scripts and reference files that shape GEO runs. Assign each to the programs and sections that should use it.
          </p>
        </div>
        <div className="flex gap-2">
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter files" className="w-48" />
          {isAdmin && <Button onClick={() => setUploadOpen(true)}><Upload className="mr-2 h-4 w-4" />Upload</Button>}
        </div>
      </header>

      <ToolkitBrand isAdmin={isAdmin} />
      {!isAdmin && me && (
        <p className="flex items-center gap-2 rounded bg-muted px-3 py-2 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" />Read-only view. Admins manage and run skills.</p>
      )}

      <section className="overflow-hidden rounded-md border border-border bg-card">
        {skillsQ.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : skillsQ.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-y-2 px-4 py-4 text-sm text-destructive">
            <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Could not load skills: {errorMessage(skillsQ.error)}</span>
            <Button size="sm" variant="outline" onClick={() => skillsQ.refetch()}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Retry</Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FileCode2 className="mx-auto h-8 w-8 text-primary/60" />
            <p className="mt-3 font-medium">{skills.length ? "No files match that filter" : "Library is empty"}</p>
            <p className="mt-1 text-sm text-muted-foreground">{isAdmin ? "Upload a .md rubric or a .py check to get started." : "An admin hasn't added any skill files yet."}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((s) => {
              const K = KIND_STYLE[s.kind];
              return (
                <li key={s.id} className={`grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_auto] md:items-center ${s.enabled ? "" : "opacity-60"}`}>
                  <div className="flex min-w-0 items-start gap-3">
                    <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded border ${K.cls}`}><K.icon className="h-4 w-4" /></div>
                    <div className="min-w-0">
                      <button type="button" onClick={() => setViewId(s.id)} className="block truncate text-left text-sm font-semibold hover:underline">{s.name}</button>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">{s.filename} · {K.label}{s.bundledKey ? " · bundled" : ""} · {fmtDate(s.createdAt)}</p>
                      {s.executionSupport && <p className="mt-1 text-xs text-muted-foreground">{s.executionSupport.status}: {s.executionSupport.reason}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {s.assignments.length === 0 ? <span className="text-xs text-muted-foreground">Unassigned</span> : s.assignments.map((a) => (
                      <span key={`${a.program}:${a.section}`} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{programLabel(config, a.program)} / {a.section}</span>
                    ))}
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    <Switch checked={s.enabled} disabled={!isAdmin || update.isPending} onCheckedChange={(v) => toggle(s, v)} aria-label="Enabled" className="mr-2" />
                    <Button size="icon" variant="ghost" onClick={() => setViewId(s.id)} aria-label="View"><Eye className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" onClick={() => download(s)} aria-label="Download"><Download className="h-4 w-4" /></Button>
                    {isAdmin && <Button size="icon" variant="ghost" onClick={() => setToDelete(s)} aria-label="Delete" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Workbench skills={skills} config={config} isAdmin={isAdmin} />

      <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} config={config} />
      <SkillSheet skillId={viewId} onClose={() => setViewId(null)} config={config} isAdmin={isAdmin} />
      <AlertDialog open={!!toDelete} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {toDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>The file and its assignments are removed. Past run reports stay in history.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={del.isPending} onClick={(e) => { e.preventDefault(); confirmDelete(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {del.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
