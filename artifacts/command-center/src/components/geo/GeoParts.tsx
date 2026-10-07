import { useEffect, useState } from "react";
import { AlertTriangle, Download, FileText, Printer, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { downloadGeoOutput } from "@workspace/api-client-react";
import {
  Markdown, downloadText, fmtDate, modeLabel, printReport, reportFileName, PROVIDER_LABELS,
  type GeoRun, type GeoProviderId,
} from "@/lib/geo";
import { ExternalEvidence } from "./ExternalEvidence";

export function CostConfirmDialog({
  open, onOpenChange, onConfirm, isScript, provider, summary,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onConfirm: () => void;
  isScript: boolean;
  provider: GeoProviderId;
  summary: string;
}) {
  const [ack, setAck] = useState(false);
  useEffect(() => { if (!open) setAck(false); }, [open]);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm billable run</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm">
              <p className="text-foreground">{summary}</p>
              {isScript ? (
                <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">Executable script — runs with Claude, billed directly to Anthropic.</p>
                  <p className="mt-1">
                    The selected provider is ignored for scripts. The hosted environment has no internet access and
                    only preinstalled dependencies. Scripts that need network calls or extra packages may fail;
                    success is not guaranteed.
                  </p>
                </div>
              ) : (
                <div className="rounded border border-primary/30 bg-primary/5 p-3">
                  <p className="font-semibold text-foreground">Text AI via {PROVIDER_LABELS[provider]} — consumes Replit AI credits.</p>
                  <p className="mt-1">Cost scales with site size and mode. Runs take roughly 1–3 minutes. If executable skills are assigned to this GEO section, they also run through Claude and incur direct Anthropic charges.</p>
                </div>
              )}
              <label className="flex items-start gap-2 text-foreground">
                <Checkbox checked={ack} onCheckedChange={(v) => setAck(v === true)} className="mt-0.5" />
                <span>I understand this run incurs cost.</span>
              </label>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={!ack} onClick={onConfirm}>Run now</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function StatusBadge({ status }: { status: GeoRun["status"] }) {
  if (status === "completed")
    return <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-3 w-3" />Completed</Badge>;
  if (status === "failed")
    return <Badge variant="outline" className="gap-1 border-destructive/50 text-destructive"><XCircle className="h-3 w-3" />Failed</Badge>;
  return <Badge variant="outline" className="gap-1 border-primary/40 text-primary"><Loader2 className="h-3 w-3 animate-spin" />Running</Badge>;
}

export function PendingStrip({ label }: { label: string }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="overflow-hidden rounded-md border border-primary/30 bg-primary/5">
      <div className="h-0.5 w-full overflow-hidden bg-primary/10">
        <div className="h-full w-1/3 animate-[geo-sweep_1.6s_ease-in-out_infinite] bg-primary" />
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
        <div className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span className="font-medium">{label}</span>
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")} elapsed · typically 1–3 min · keep this tab open
        </span>
      </div>
    </div>
  );
}

export function ReportPanel({ run, domain }: { run: GeoRun; domain: string | null | undefined }) {
  const { toast } = useToast();
  const [downloading, setDownloading] = useState<string | null>(null);
  const outputFiles = (value: unknown): { id: string; name: string; size: number }[] => {
    if (Array.isArray(value)) return value.flatMap(outputFiles);
    if (!value || typeof value !== "object" || !("outputs" in value) || !Array.isArray(value.outputs)) return [];
    return value.outputs.filter((f) => f && typeof f.id === "string" && typeof f.name === "string" && typeof f.size === "number");
  };
  const downloadOutput = async (file: { id: string; name: string }) => {
    setDownloading(file.id);
    try {
      const blob = await downloadGeoOutput(run.id, file.id);
      if (!(blob instanceof Blob)) throw new Error("No downloadable file was returned");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({ title: "Download failed", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setDownloading(null); }
  };
  const title = `${domain ?? "site"} — ${modeLabel(run.mode)}`;
  return (
    <div className="rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            <span className="truncate text-sm font-semibold">{title}</span>
            <StatusBadge status={run.status} />
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            Run #{run.id} · {PROVIDER_LABELS[run.provider] ?? run.provider} · started {fmtDate(run.createdAt)} · finished {fmtDate(run.completedAt)}
            {run.skillIds.length > 0 && ` · skills ${run.skillIds.join(", ")}`}
          </p>
        </div>
        {run.report && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadText(reportFileName(domain, run), run.report ?? "")}>
              <Download className="mr-1.5 h-3.5 w-3.5" />.md
            </Button>
            <Button
              size="sm"
              variant={run.mode === "report-pdf" ? "default" : "outline"}
              onClick={() => {
                if (!printReport(title, run.report ?? ""))
                  toast({ title: "Pop-up blocked", description: "Allow pop-ups to print this report to PDF.", variant: "destructive" });
              }}
            >
              <Printer className="mr-1.5 h-3.5 w-3.5" />Print / PDF
            </Button>
          </div>
        )}
      </div>
      {run.status === "failed" && (
        <div className="m-4 flex gap-2 rounded border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="whitespace-pre-wrap">{run.error ?? "The run failed without an error message."}</span>
        </div>
      )}
      {run.report ? (
        <article className="prose prose-sm max-w-none px-5 py-4 dark:prose-invert prose-headings:tracking-tight prose-a:text-primary prose-table:text-xs">
          <Markdown source={run.report} />
        </article>
      ) : run.status !== "failed" ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">This run has not produced a report yet.</p>
      ) : null}
      {outputFiles(run.execution).length > 0 && <div className="flex flex-wrap gap-2 border-t border-border p-4">
        {outputFiles(run.execution).map((file) => <Button key={file.id} size="sm" variant="outline" disabled={downloading !== null} onClick={() => downloadOutput(file)}>
          <Download className="mr-2 h-3.5 w-3.5" />{file.name} ({Math.ceil(file.size / 1024)} KB)
        </Button>)}
      </div>}
      {run.execution != null && (
        <details className="border-t border-border px-4 py-3 text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground">Execution details</summary>
          <pre className="mt-2 max-h-72 overflow-auto rounded bg-muted p-3 font-mono text-[11px]">
            {typeof run.execution === "string" ? run.execution : JSON.stringify(run.execution, null, 2)}
          </pre>
        </details>
      )}
      <ExternalEvidence evidence={run.evidence} />
    </div>
  );
}

export function RunHistory({
  runs, selectedId, onSelect,
}: { runs: GeoRun[]; selectedId: number | null; onSelect: (id: number) => void }) {
  return (
    <ol className="divide-y divide-border">
      {runs.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onSelect(r.id)}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60 ${selectedId === r.id ? "bg-primary/5 shadow-[inset_2px_0_0_hsl(var(--primary))]" : ""}`}
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{modeLabel(r.mode)}</span>
              <span className="block font-mono text-[11px] text-muted-foreground">#{r.id} · {PROVIDER_LABELS[r.provider] ?? r.provider} · {fmtDate(r.createdAt)}</span>
            </span>
            <StatusBadge status={r.status} />
          </button>
        </li>
      ))}
    </ol>
  );
}
