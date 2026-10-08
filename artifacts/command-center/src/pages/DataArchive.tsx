import { useMemo, useState } from "react";
import {
  useGetDataArchive,
  getGetDataArchiveQueryKey,
  useGetBackupOverview,
  getGetBackupOverviewQueryKey,
  useRunBackup,
  useVerifyBackup,
  useRestoreBackupCheck,
  useRunBackupIntegrityCheck,
  useUpdateIntegritySchedule,
  useGetIntegrityHistory,
  getGetIntegrityHistoryQueryKey,
  downloadBackup,
  useGetMe,
  IntegrityCadence,
  IntegrityOutcome,
  type ArchiveSource,
  type BackupRun,
  type RestoreCheckResult,
  type IntegrityHistoryEntry,
  type GetIntegrityHistoryParams,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDistanceToNow } from "date-fns";
import {
  Archive,
  Database,
  ShieldCheck,
  CalendarClock,
  Download,
  Play,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldQuestion,
  FlaskConical,
  ShieldAlert,
  HelpCircle,
} from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

function fmtBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtMonths(m: number | null): string {
  if (m == null) return "First-party";
  if (m < 1) return "<1 mo";
  return `${m} mo`;
}

function fmtDate(d: string | null): string {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "—";
  }
}

function CoverageBadge({ source }: { source: ArchiveSource }) {
  if (source.coverageStatus === "first_party") {
    return (
      <Badge variant="secondary" className="gap-1">
        <ShieldCheck className="h-3 w-3" />
        System of record
      </Badge>
    );
  }
  if (source.coverageStatus === "beyond") {
    return (
      <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600">
        <ShieldCheck className="h-3 w-3" />
        {source.monthsBeyondPlatform} mo beyond platform
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 text-muted-foreground">
      <CalendarClock className="h-3 w-3" />
      Building history
    </Badge>
  );
}

function IntegrityCell({ run }: { run: BackupRun }) {
  if (run.integrityCheckedAt == null) {
    return <span className="text-xs text-muted-foreground">Not checked</span>;
  }
  const when = formatDistanceToNow(new Date(run.integrityCheckedAt), {
    addSuffix: true,
  });
  if (run.integrityOk === true) {
    return (
      <div className="space-y-0.5" title={run.integrityMessage ?? undefined}>
        <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600">
          <ShieldCheck className="h-3 w-3" />
          Passed
        </Badge>
        <div className="text-xs text-muted-foreground">{when}</div>
      </div>
    );
  }
  if (run.integrityOk === false) {
    return (
      <div className="space-y-0.5" title={run.integrityMessage ?? undefined}>
        <Badge variant="destructive" className="gap-1">
          <ShieldAlert className="h-3 w-3" />
          Failed
        </Badge>
        <div className="text-xs text-muted-foreground">{when}</div>
      </div>
    );
  }
  return (
    <div className="space-y-0.5" title={run.integrityMessage ?? undefined}>
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <HelpCircle className="h-3 w-3" />
        Inconclusive
      </Badge>
      <div className="text-xs text-muted-foreground">{when}</div>
    </div>
  );
}

function VerdictBadge({ ok, ran }: { ok: boolean | null; ran: boolean }) {
  if (!ran) {
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <HelpCircle className="h-3 w-3" />
        Skipped
      </Badge>
    );
  }
  if (ok === true) {
    return (
      <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600">
        <ShieldCheck className="h-3 w-3" />
        Passed
      </Badge>
    );
  }
  if (ok === false) {
    return (
      <Badge variant="destructive" className="gap-1">
        <ShieldAlert className="h-3 w-3" />
        Failed
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 text-muted-foreground">
      <HelpCircle className="h-3 w-3" />
      Inconclusive
    </Badge>
  );
}

const CADENCE_LABELS: Record<string, string> = {
  off: "Off",
  daily: "Daily",
  weekly: "Weekly",
};

const HISTORY_PAGE_SIZE = 25;

function statusBadge(status: BackupRun["status"]) {
  if (status === "completed") {
    return (
      <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600">
        <CheckCircle2 className="h-3 w-3" />
        Completed
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="destructive" className="gap-1">
        <AlertCircle className="h-3 w-3" />
        Failed
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1">
      <Loader2 className="h-3 w-3 animate-spin" />
      Running
    </Badge>
  );
}

export default function DataArchive() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: archive, isLoading } = useGetDataArchive({
    query: { queryKey: getGetDataArchiveQueryKey() },
  });

  const { data: backups, isLoading: isLoadingBackups } = useGetBackupOverview({
    query: {
      enabled: isAdmin,
      queryKey: getGetBackupOverviewQueryKey(),
      refetchInterval: 10000,
    },
  });

  const runBackup = useRunBackup();

  const handleRunBackup = () => {
    runBackup.mutate(undefined, {
      onSuccess: () => {
        toast({
          title: "Backup started",
          description: "A new database backup is running. Status refreshes shortly.",
        });
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: getGetBackupOverviewQueryKey() });
        }, 1500);
      },
      onError: () => {
        toast({
          title: "Failed to start backup",
          variant: "destructive",
        });
      },
    });
  };

  const verifyBackup = useVerifyBackup();
  const restoreCheck = useRestoreBackupCheck();
  const integrityCheck = useRunBackupIntegrityCheck();

  // Integrity-check history filters (full searchable record, beyond recent 20).
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [historyOutcome, setHistoryOutcome] = useState<IntegrityOutcome | "all">("all");
  const [historyPage, setHistoryPage] = useState(0);

  // Filters that scope the matching set (shared by the paged query and export).
  const historyFilters = useMemo<GetIntegrityHistoryParams>(() => {
    const params: GetIntegrityHistoryParams = {};
    if (historyFrom) params.from = new Date(`${historyFrom}T00:00:00.000`).toISOString();
    if (historyTo) params.to = new Date(`${historyTo}T23:59:59.999`).toISOString();
    if (historyOutcome !== "all") params.outcome = historyOutcome;
    return params;
  }, [historyFrom, historyTo, historyOutcome]);

  // Changing filters always returns to the first page.
  const historyParams = useMemo<GetIntegrityHistoryParams>(
    () => ({
      ...historyFilters,
      limit: HISTORY_PAGE_SIZE,
      offset: historyPage * HISTORY_PAGE_SIZE,
    }),
    [historyFilters, historyPage],
  );

  const {
    data: integrityHistory,
    isLoading: isLoadingHistory,
    isFetching: isFetchingHistory,
  } = useGetIntegrityHistory(historyParams, {
    query: {
      enabled: isAdmin,
      queryKey: getGetIntegrityHistoryQueryKey(historyParams),
    },
  });

  const historyEntries = integrityHistory?.entries ?? [];
  const historyTotal = integrityHistory?.total ?? 0;
  const historyPageCount = Math.max(1, Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
  const hasHistoryFilters =
    historyFrom !== "" || historyTo !== "" || historyOutcome !== "all";

  // Clamp the page if the matching set shrank (e.g. after applying a filter).
  // Only act on a real loaded total — during a page refetch the query data is
  // briefly undefined (total 0), which must NOT bounce the user back to page 1.
  if (integrityHistory && historyPage > 0 && historyPage >= historyPageCount) {
    setHistoryPage(historyPageCount - 1);
  }

  const [isExportingHistory, setIsExportingHistory] = useState(false);

  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreCheckResult | null>(null);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);

  const handleDownload = async (run: BackupRun) => {
    setDownloadingId(run.id);
    try {
      const blob = await downloadBackup(run.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = run.fileName ?? `backup-${run.id}.dump`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: "Download failed", variant: "destructive" });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleVerify = (run: BackupRun) => {
    verifyBackup.mutate(
      { id: run.id },
      {
        onSuccess: (result) => {
          toast({
            title: "Backup verified",
            description: `Archive is readable — ${result.tableCount} tables.`,
          });
          queryClient.invalidateQueries({ queryKey: getGetBackupOverviewQueryKey() });
        },
        onError: () => {
          toast({ title: "Verification failed", variant: "destructive" });
        },
      },
    );
  };

  const handleRestoreCheck = (run: BackupRun) => {
    restoreCheck.mutate(
      { id: run.id },
      {
        onSuccess: (result) => {
          setRestoreResult(result);
          setRestoreDialogOpen(true);
          queryClient.invalidateQueries({ queryKey: getGetBackupOverviewQueryKey() });
        },
        onError: () => {
          toast({ title: "Restore check failed", variant: "destructive" });
        },
      },
    );
  };

  const updateSchedule = useUpdateIntegritySchedule();

  const handleCadenceChange = (cadence: string) => {
    updateSchedule.mutate(
      { data: { cadence: cadence as IntegrityCadence } },
      {
        onSuccess: (result) => {
          const label =
            result.cadence === "off"
              ? "Integrity checks turned off"
              : `Integrity checks set to ${result.cadence}`;
          toast({ title: "Schedule updated", description: label });
          queryClient.invalidateQueries({ queryKey: getGetBackupOverviewQueryKey() });
        },
        onError: () => {
          toast({ title: "Failed to update schedule", variant: "destructive" });
        },
      },
    );
  };

  const handleIntegrityCheck = () => {
    integrityCheck.mutate(undefined, {
      onSuccess: (result) => {
        const title =
          result.integrityOk === true
            ? "Integrity check passed"
            : result.integrityOk === false
              ? "Integrity check failed"
              : result.ran
                ? "Integrity check inconclusive"
                : "No backup to check";
        toast({
          title,
          description: result.message,
          variant: result.integrityOk === false ? "destructive" : undefined,
        });
        queryClient.invalidateQueries({ queryKey: getGetBackupOverviewQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetIntegrityHistoryQueryKey() });
      },
      onError: () => {
        toast({ title: "Integrity check failed to run", variant: "destructive" });
      },
    });
  };

  const sources = archive?.sources ?? [];

  const {
    sorted: sortedSources,
    sortKey: sourcesSortKey,
    sortDir: sourcesSortDir,
    toggleSort: toggleSourcesSort,
  } = useSortableTable(
    sources,
    {
      source: (s) => s.label,
      held: (s) => s.heldMonths,
      platformLimit: (s) => s.platformRetentionMonths,
      coverage: (s) => s.coverageStatus,
      points: (s) => s.points,
      yoy: (s) => s.yoyEligible,
    },
    { initialKey: "points", initialDir: "desc" },
  );

  const backupRuns = backups?.runs ?? [];

  const {
    sorted: sortedRuns,
    sortKey: runsSortKey,
    sortDir: runsSortDir,
    toggleSort: toggleRunsSort,
  } = useSortableTable(
    backupRuns,
    {
      when: (r) => r.startedAt,
      trigger: (r) => r.trigger,
      status: (r) => r.status,
      tables: (r) => r.tableCount,
      size: (r) => r.sizeBytes,
      verified: (r) => r.verified,
      integrity: (r) =>
        r.integrityCheckedAt == null
          ? ""
          : r.integrityOk === true
            ? "passed"
            : r.integrityOk === false
              ? "failed"
              : "inconclusive",
    },
    { initialKey: "when", initialDir: "desc" },
  );

  // Build the streaming CSV export URL from the current active filters. The
  // server streams rows directly — the browser never accumulates the full set.
  const buildExportUrl = () => {
    const params = new URLSearchParams();
    if (historyFilters.from) params.set("from", historyFilters.from);
    if (historyFilters.to) params.set("to", historyFilters.to);
    if (historyFilters.outcome) params.set("outcome", historyFilters.outcome);
    const qs = params.toString();
    return `/api/backups/integrity-history/export${qs ? `?${qs}` : ""}`;
  };

  const exportIntegrityHistory = async () => {
    setIsExportingHistory(true);

    // showSaveFilePicker requires a transient user activation, which is
    // consumed by the first top-level await. Open the dialog NOW — before any
    // network I/O — so the activation is still live. On browsers without the
    // File System Access API (Firefox, Safari) writable stays null and we fall
    // back to an in-memory Blob download.
    //
    // showSaveFilePicker is absent from older lib.dom.d.ts versions; we feature-
    // detect it at runtime and cast conservatively (no `any`).
    type FSAWindow = Window & {
      showSaveFilePicker?(opts: {
        suggestedName?: string;
        types?: Array<{ description?: string; accept?: Record<string, string[]> }>;
      }): Promise<{ createWritable(): Promise<WritableStream> }>;
    };
    const fsaw = window as FSAWindow;

    const defaultFilename = `integrity-history-${new Date().toISOString().slice(0, 10)}.csv`;
    let writable: WritableStream | null = null;

    try {
      if (typeof fsaw.showSaveFilePicker === "function") {
        // User activation is still valid here. If the user dismisses the dialog
        // the promise rejects with an AbortError — caught below.
        const fileHandle = await fsaw.showSaveFilePicker({
          suggestedName: defaultFilename,
          types: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }],
        });
        writable = await fileHandle.createWritable();
      }

      // Fetch the export now, with credentials so Clerk's session cookie is
      // sent. This replaces the old anchor-click and lets us inspect the
      // response status before any bytes are written to disk or memory.
      const response = await fetch(buildExportUrl(), { credentials: "include" });

      const abortWritable = () => writable?.abort().catch(() => undefined);

      if (response.status === 401) {
        await abortWritable();
        toast({
          title: "Session expired",
          description: "Please sign in again and retry the export.",
          variant: "destructive",
        });
        return;
      }

      if (!response.ok) {
        await abortWritable();
        toast({
          title: "Export failed",
          description: `Server returned ${response.status}. Please try again.`,
          variant: "destructive",
        });
        return;
      }

      // Guard against auth-redirect responses that silently return HTML instead
      // of CSV. response.redirected signals the server sent a redirect (e.g. to
      // a login page); a non-CSV content-type is a further belt-and-suspenders
      // check for middleware that rewrites the body without changing the status.
      const contentType = response.headers.get("Content-Type") ?? "";
      if (response.redirected || !contentType.includes("text/csv")) {
        await abortWritable();
        toast({
          title: "Session expired",
          description: "Please sign in again and retry the export.",
          variant: "destructive",
        });
        return;
      }

      if (!response.body) {
        await abortWritable();
        toast({
          title: "Export failed",
          description: "No response body received.",
          variant: "destructive",
        });
        return;
      }

      // Refine the filename from Content-Disposition if the server supplied one.
      const disposition = response.headers.get("Content-Disposition");
      const match = disposition?.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
      const filename = match ? match[1].replace(/['"]/g, "") : defaultFilename;

      if (writable) {
        // FSA path (Chrome/Edge 86+): pipe the ReadableStream directly to the
        // file WritableStream. Bytes flow from the server straight to disk —
        // the full export is never accumulated in browser memory.
        await response.body.pipeTo(writable);
      } else {
        // Fallback (Firefox, Safari): the File System Access API is unavailable,
        // so we accumulate chunks into a Blob and trigger a Blob-URL download.
        // The full response must fit in browser memory before the save dialog
        // appears. For Chrome/Edge the FSA path above avoids this buffering.
        const chunks: BlobPart[] = [];
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const blob = new Blob(chunks, { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      // AbortError: user dismissed the save dialog — reset spinner silently.
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast({
        title: "Export failed",
        description: "An unexpected error occurred. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsExportingHistory(false);
    }
  };

  const exportSources = () => {
    const downloaded = exportToCsv("data-archive-retention", sources, [
      { header: "Source", accessor: (s) => s.label },
      { header: "Category", accessor: (s) => s.category },
      { header: "Earliest", accessor: (s) => fmtDate(s.earliest) },
      { header: "Latest", accessor: (s) => fmtDate(s.latest) },
      { header: "Held (months)", accessor: (s) => s.heldMonths },
      { header: "Data points", accessor: (s) => s.points },
      {
        header: "Platform retention (months)",
        accessor: (s) => (s.platformRetentionMonths == null ? "first-party" : s.platformRetentionMonths),
      },
      { header: "Coverage", accessor: (s) => s.coverageStatus },
      { header: "Months beyond platform", accessor: (s) => s.monthsBeyondPlatform },
      { header: "YoY eligible", accessor: (s) => (s.yoyEligible ? "yes" : "no") },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No data sources to export.", variant: "destructive" });
    }
  };

  const totalPoints = useMemo(
    () => (archive?.totals.totalDataPoints ?? 0).toLocaleString("en-US"),
    [archive?.totals.totalDataPoints],
  );

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Archive className="h-6 w-6" />
            Historical Archive
          </h1>
          <p className="text-muted-foreground">
            Data insurance — how much marketing history we retain beyond each platform's own limits.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={exportSources} disabled={!sources.length}>
          <Download className="mr-2 h-4 w-4" />
          Export
        </Button>
      </div>

      {/* KPI tiles */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Tracked sources</CardDescription>
            <CardTitle className="text-3xl">
              {isLoading ? <Skeleton className="h-8 w-16" /> : archive?.totals.sources ?? 0}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Beyond platform retention</CardDescription>
            <CardTitle className="text-3xl text-emerald-600">
              {isLoading ? <Skeleton className="h-8 w-16" /> : archive?.totals.sourcesBeyondPlatform ?? 0}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Archived data points</CardDescription>
            <CardTitle className="text-3xl">
              {isLoading ? <Skeleton className="h-8 w-24" /> : totalPoints}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>YoY-ready sources</CardDescription>
            <CardTitle className="text-3xl">
              {isLoading ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                `${archive?.totals.yoyEligibleSources ?? 0}/${archive?.totals.sources ?? 0}`
              )}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Retention table */}
      <Card>
        <CardHeader>
          <CardTitle>Retention by data source</CardTitle>
          <CardDescription>
            Year-over-year comparisons unlock once a source holds {archive?.yoyThresholdMonths ?? 13}+ months of continuous history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader
                    label="Source"
                    sortKey="source"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                  />
                  <SortableHeader
                    label="History held"
                    sortKey="held"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                  />
                  <SortableHeader
                    label="Platform limit"
                    sortKey="platformLimit"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                  />
                  <SortableHeader
                    label="Coverage"
                    sortKey="coverage"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                  />
                  <SortableHeader
                    label="Data points"
                    sortKey="points"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                    align="right"
                  />
                  <SortableHeader
                    label="YoY"
                    sortKey="yoy"
                    activeKey={sourcesSortKey}
                    dir={sourcesSortDir}
                    onSort={toggleSourcesSort}
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedSources.map((s) => (
                  <TableRow key={s.key}>
                    <TableCell>
                      <div className="font-medium">{s.label}</div>
                      <div className="text-xs text-muted-foreground">{s.category}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{fmtMonths(s.heldMonths)}</div>
                      <div className="text-xs text-muted-foreground">
                        {fmtDate(s.earliest)} – {fmtDate(s.latest)}
                      </div>
                    </TableCell>
                    <TableCell>{fmtMonths(s.platformRetentionMonths)}</TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <CoverageBadge source={s} />
                        <div className="max-w-md text-xs text-muted-foreground">{s.note}</div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s.points.toLocaleString("en-US")}
                    </TableCell>
                    <TableCell>
                      {s.yoyEligible ? (
                        <Badge variant="secondary">Ready</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {Math.max(0, (archive?.yoyThresholdMonths ?? 13) - s.heldMonths).toFixed(1)} mo to go
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Backups — admin only */}
      {isAdmin && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-5 w-5" />
                Database backups
              </CardTitle>
              <CardDescription>
                {backups?.schedule ?? "Nightly"} · integrity check {backups?.integrityCheckSchedule ?? "weekly"} · most recent 14 retained
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={backups?.integrityCadence ?? IntegrityCadence.weekly}
                onValueChange={handleCadenceChange}
                disabled={updateSchedule.isPending || !backups}
              >
                <SelectTrigger
                  className="h-9 w-full sm:w-[150px]"
                  title="How often the integrity check runs automatically"
                >
                  <CalendarClock className="mr-1 h-4 w-4 text-muted-foreground" />
                  <SelectValue placeholder="Schedule" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={IntegrityCadence.weekly}>Weekly</SelectItem>
                  <SelectItem value={IntegrityCadence.daily}>Daily</SelectItem>
                  <SelectItem value={IntegrityCadence.off}>Off</SelectItem>
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                onClick={handleIntegrityCheck}
                disabled={integrityCheck.isPending || !backups?.totalBackups}
                title="Run the restore-integrity smoke test on the newest backup now"
              >
                {integrityCheck.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 h-4 w-4" />
                )}
                Check integrity
              </Button>
              <Button size="sm" onClick={handleRunBackup} disabled={runBackup.isPending}>
                {runBackup.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                Run backup
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Last successful backup</div>
                <div className="text-lg font-semibold">
                  {backups?.lastBackupAt
                    ? formatDistanceToNow(new Date(backups.lastBackupAt), { addSuffix: true })
                    : "—"}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Stored backups</div>
                <div className="text-lg font-semibold">{backups?.totalBackups ?? 0}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Total size on disk</div>
                <div className="text-lg font-semibold">{fmtBytes(backups?.totalSizeBytes)}</div>
              </div>
            </div>

            {isLoadingBackups ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableHeader
                      label="When"
                      sortKey="when"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <SortableHeader
                      label="Trigger"
                      sortKey="trigger"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <SortableHeader
                      label="Status"
                      sortKey="status"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <SortableHeader
                      label="Tables"
                      sortKey="tables"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <SortableHeader
                      label="Size"
                      sortKey="size"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Verified"
                      sortKey="verified"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <SortableHeader
                      label="Integrity"
                      sortKey="integrity"
                      activeKey={runsSortKey}
                      dir={runsSortDir}
                      onSort={toggleRunsSort}
                    />
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedRuns.map((r) => {
                    const canAct = r.status === "completed";
                    const verifyingThis = verifyBackup.isPending && verifyBackup.variables?.id === r.id;
                    const restoringThis = restoreCheck.isPending && restoreCheck.variables?.id === r.id;
                    return (
                      <TableRow key={r.id}>
                        <TableCell>
                          {formatDistanceToNow(new Date(r.startedAt), { addSuffix: true })}
                        </TableCell>
                        <TableCell className="capitalize">{r.trigger}</TableCell>
                        <TableCell>{statusBadge(r.status)}</TableCell>
                        <TableCell>{r.tableCount ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtBytes(r.sizeBytes)}</TableCell>
                        <TableCell>
                          {r.verified ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <IntegrityCell run={r} />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Download dump file"
                              disabled={!canAct || downloadingId === r.id}
                              onClick={() => handleDownload(r)}
                            >
                              {downloadingId === r.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Download className="h-4 w-4" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Re-verify archive (pg_restore -l)"
                              disabled={!canAct || verifyingThis}
                              onClick={() => handleVerify(r)}
                            >
                              {verifyingThis ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <ShieldQuestion className="h-4 w-4" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Restore into scratch DB & compare row counts"
                              disabled={!canAct || restoringThis}
                              onClick={() => handleRestoreCheck(r)}
                            >
                              {restoringThis ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <FlaskConical className="h-4 w-4" />
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {(backups?.runs ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center text-muted-foreground">
                        No backups recorded yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
            <Progress value={Math.min(100, ((backups?.totalBackups ?? 0) / 14) * 100)} className="h-1.5" />
          </CardContent>
        </Card>
      )}

      {/* Integrity-check history — admin only */}
      {isAdmin && (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" />
                  Integrity-check history
                </CardTitle>
                <CardDescription>
                  Recent restore-integrity checks and their outcomes. Runs{" "}
                  {backups?.integrityCadence
                    ? CADENCE_LABELS[backups.integrityCadence].toLowerCase()
                    : "on schedule"}
                  , plus any manual checks.
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={exportIntegrityHistory}
                disabled={historyTotal === 0 || isExportingHistory}
                title="Download every matching integrity-check as CSV (streamed)"
              >
                {isExportingHistory ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-2 h-4 w-4" />
                )}
                {isExportingHistory ? "Exporting…" : "Export CSV"}
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-3 pt-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="history-from">
                  From
                </label>
                <Input
                  id="history-from"
                  type="date"
                  className="h-9 w-full sm:w-[150px]"
                  value={historyFrom}
                  max={historyTo || undefined}
                  onChange={(e) => {
                    setHistoryFrom(e.target.value);
                    setHistoryPage(0);
                  }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="history-to">
                  To
                </label>
                <Input
                  id="history-to"
                  type="date"
                  className="h-9 w-full sm:w-[150px]"
                  value={historyTo}
                  min={historyFrom || undefined}
                  onChange={(e) => {
                    setHistoryTo(e.target.value);
                    setHistoryPage(0);
                  }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="history-outcome">
                  Outcome
                </label>
                <Select
                  value={historyOutcome}
                  onValueChange={(v) => {
                    setHistoryOutcome(v as IntegrityOutcome | "all");
                    setHistoryPage(0);
                  }}
                >
                  <SelectTrigger id="history-outcome" className="h-9 w-full sm:w-[160px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All outcomes</SelectItem>
                    <SelectItem value={IntegrityOutcome.passed}>Passed</SelectItem>
                    <SelectItem value={IntegrityOutcome.failed}>Failed</SelectItem>
                    <SelectItem value={IntegrityOutcome.inconclusive}>Inconclusive</SelectItem>
                    <SelectItem value={IntegrityOutcome.skipped}>Skipped</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {hasHistoryFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9"
                  onClick={() => {
                    setHistoryFrom("");
                    setHistoryTo("");
                    setHistoryOutcome("all");
                    setHistoryPage(0);
                  }}
                >
                  Clear filters
                </Button>
              )}
              <span className="ml-auto self-center text-xs text-muted-foreground">
                {isFetchingHistory
                  ? "Loading…"
                  : `${historyTotal.toLocaleString("en-US")} ${historyTotal === 1 ? "check" : "checks"}${hasHistoryFilters ? " (filtered)" : ""}`}
              </span>
            </div>
          </CardHeader>
          <CardContent>
            {isLoadingHistory ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Trigger</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Backup</TableHead>
                    <TableHead>Alerted</TableHead>
                    <TableHead>Detail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {historyEntries.map((h: IntegrityHistoryEntry) => (
                    <TableRow key={h.id}>
                      <TableCell title={new Date(h.createdAt).toLocaleString()}>
                        {formatDistanceToNow(new Date(h.createdAt), {
                          addSuffix: true,
                        })}
                      </TableCell>
                      <TableCell className="capitalize">{h.triggeredBy}</TableCell>
                      <TableCell>
                        <VerdictBadge ok={h.integrityOk} ran={h.ran} />
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">
                        {h.backupId != null ? `#${h.backupId}` : "—"}
                      </TableCell>
                      <TableCell>
                        {h.alerted ? (
                          <Badge variant="destructive" className="gap-1">
                            <AlertCircle className="h-3 w-3" />
                            Yes
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">No</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-md text-xs text-muted-foreground">
                        {h.message}
                      </TableCell>
                    </TableRow>
                  ))}
                  {historyEntries.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground">
                        {hasHistoryFilters
                          ? "No integrity checks match these filters."
                          : "No integrity checks have run yet."}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
            {historyTotal > HISTORY_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-y-2 gap-4 pt-4">
                <span className="text-xs text-muted-foreground">
                  {`Showing ${(historyPage * HISTORY_PAGE_SIZE + 1).toLocaleString("en-US")}–${Math.min(
                    (historyPage + 1) * HISTORY_PAGE_SIZE,
                    historyTotal,
                  ).toLocaleString("en-US")} of ${historyTotal.toLocaleString("en-US")}`}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    Page {historyPage + 1} of {historyPageCount.toLocaleString("en-US")}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={historyPage === 0 || isFetchingHistory}
                    onClick={() => setHistoryPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={historyPage + 1 >= historyPageCount || isFetchingHistory}
                    onClick={() => setHistoryPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={restoreDialogOpen} onOpenChange={setRestoreDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {restoreResult?.ok ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : (
                <AlertCircle className="h-5 w-5 text-amber-600" />
              )}
              Restore smoke test
            </DialogTitle>
            <DialogDescription>{restoreResult?.message}</DialogDescription>
          </DialogHeader>
          {restoreResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground">Scratch DB: </span>
                  <span className="font-mono text-xs">{restoreResult.scratchDb}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Duration: </span>
                  {(restoreResult.durationMs / 1000).toFixed(1)}s
                </div>
                <div>
                  <span className="text-muted-foreground">Mismatches: </span>
                  {restoreResult.mismatchCount}
                </div>
              </div>
              {restoreResult.tables.length > 0 && (
                <div className="max-h-80 overflow-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Table</TableHead>
                        <TableHead className="text-right">Live</TableHead>
                        <TableHead className="text-right">Restored</TableHead>
                        <TableHead className="text-right">Match</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {restoreResult.tables.map((t) => (
                        <TableRow key={t.table}>
                          <TableCell className="font-mono text-xs">{t.table}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t.liveCount.toLocaleString("en-US")}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t.restoredCount.toLocaleString("en-US")}
                          </TableCell>
                          <TableCell className="text-right">
                            {t.match ? (
                              <CheckCircle2 className="ml-auto h-4 w-4 text-emerald-600" />
                            ) : (
                              <AlertCircle className="ml-auto h-4 w-4 text-amber-600" />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
