import { useMemo } from "react";
import {
  useGetDataArchive,
  getGetDataArchiveQueryKey,
  useGetBackupOverview,
  getGetBackupOverviewQueryKey,
  useRunBackup,
  useGetMe,
  type ArchiveSource,
  type BackupRun,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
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
} from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";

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

  const sources = archive?.sources ?? [];

  const exportSources = () => {
    exportToCsv("data-archive-retention", sources, [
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
  };

  const totalPoints = useMemo(
    () => (archive?.totals.totalDataPoints ?? 0).toLocaleString("en-US"),
    [archive?.totals.totalDataPoints],
  );

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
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
                  <TableHead>Source</TableHead>
                  <TableHead>History held</TableHead>
                  <TableHead>Platform limit</TableHead>
                  <TableHead>Coverage</TableHead>
                  <TableHead className="text-right">Data points</TableHead>
                  <TableHead>YoY</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.map((s) => (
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
                {backups?.schedule ?? "Nightly"} · verified via restore check · most recent 14 retained
              </CardDescription>
            </div>
            <Button size="sm" onClick={handleRunBackup} disabled={runBackup.isPending}>
              {runBackup.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Play className="mr-2 h-4 w-4" />
              )}
              Run backup
            </Button>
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
                    <TableHead>When</TableHead>
                    <TableHead>Trigger</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Tables</TableHead>
                    <TableHead className="text-right">Size</TableHead>
                    <TableHead>Verified</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(backups?.runs ?? []).map((r) => (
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
                    </TableRow>
                  ))}
                  {(backups?.runs ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground">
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
    </div>
  );
}
