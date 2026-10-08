import {
  useGetSyncStatus,
  getGetSyncStatusQueryKey,
  useTriggerSync,
  useListDataSources,
  getListDataSourcesQueryKey,
  useUpdateDataSource,
  useGetMe,
  type DataSourceSetting,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { RefreshCw, Play, AlertCircle, CheckCircle2, Download, Gauge } from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

const FREQUENCY_OPTIONS = [
  { value: "manual", label: "Manual only" },
  { value: "hourly", label: "Hourly" },
  { value: "every_6h", label: "Every 6 hours" },
  { value: "every_12h", label: "Every 12 hours" },
  { value: "daily", label: "Daily" },
] as const;

function quotaTone(pct: number): string {
  if (pct >= 90) return "text-destructive";
  if (pct >= 70) return "text-amber-500";
  return "text-emerald-500";
}

export default function SyncStatus() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const { data: jobs, isLoading } = useGetSyncStatus({
    query: { refetchInterval: 5000, queryKey: getGetSyncStatusQueryKey() },
  });

  const { data: dataSources = [], isLoading: isLoadingSources } = useListDataSources({
    query: { queryKey: getListDataSourcesQueryKey() },
  });

  const triggerSync = useTriggerSync();
  const updateDataSource = useUpdateDataSource();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const handleTrigger = (
    source: "google_search_console" | "google_analytics" | "cloudflare" | "all",
  ) => {
    triggerSync.mutate(
      { data: { source } },
      {
        onSuccess: () => {
          toast({ title: "Sync triggered", description: `Started sync for ${source}` });
          queryClient.invalidateQueries({ queryKey: getGetSyncStatusQueryKey() });
        },
        onError: (err: any) => {
          toast({ title: "Failed to trigger sync", description: err.message, variant: "destructive" });
        },
      },
    );
  };

  const handleUpdateSource = (
    source: string,
    data: { syncFrequency?: DataSourceSetting["syncFrequency"]; enabled?: boolean },
  ) => {
    updateDataSource.mutate(
      { source, data },
      {
        onSuccess: () => {
          toast({ title: "Sync settings updated", description: source.replace(/_/g, " ") });
          queryClient.invalidateQueries({ queryKey: getListDataSourcesQueryKey() });
        },
        onError: (err: any) => {
          toast({ title: "Failed to update settings", description: err.message, variant: "destructive" });
        },
      },
    );
  };

  const handleExportJobs = () => {
    const downloaded = exportToCsv("sync-jobs", jobs ?? [], [
      { header: "Source", accessor: (j) => j.source },
      { header: "Status", accessor: (j) => j.status },
      { header: "Progress", accessor: (j) => j.progress ?? 0 },
      { header: "Started", accessor: (j) => j.startedAt },
      { header: "Completed", accessor: (j) => j.completedAt ?? "" },
      { header: "Properties Synced", accessor: (j) => j.propertiesSynced ?? "" },
      { header: "New Properties", accessor: (j) => j.newPropertiesFound ?? "" },
      { header: "Error", accessor: (j) => j.errorMessage ?? "" },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No sync jobs to download.", variant: "destructive" });
    }
  };

  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    jobs ?? [],
    {
      source: (j) => j.source,
      status: (j) => j.status,
      started: (j) => j.startedAt,
      duration: (j) =>
        j.completedAt
          ? Math.round(
              (new Date(j.completedAt).getTime() - new Date(j.startedAt).getTime()) / 1000,
            )
          : null,
    },
    { initialKey: "started", initialDir: "desc" },
  );

  const isSyncing = jobs?.some((j) => j.status === "pending" || j.status === "running");

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Sync Status</h1>
          <p className="text-muted-foreground mt-2">Monitor background jobs, data ingestion, and API quotas.</p>
        </div>
        {isAdmin && (
          <Button onClick={() => handleTrigger("all")} disabled={triggerSync.isPending || isSyncing}>
            <Play className="h-4 w-4 mr-2" />
            Trigger Full Sync
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gauge className="h-5 w-5" /> API Quotas &amp; Sync Frequency
          </CardTitle>
          <CardDescription>
            {isAdmin
              ? "Configure how often each source syncs and watch daily API usage."
              : "Daily API usage per data source. Frequency is admin-configurable."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingSources ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          ) : dataSources.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">No data sources configured.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {dataSources.map((ds) => {
                const pct = ds.quotaLimit > 0
                  ? Math.min(100, Math.round((ds.quotaUsed / ds.quotaLimit) * 100))
                  : 0;
                return (
                  <div key={ds.id} className="rounded-md border p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-y-2">
                      <div className="font-medium">{ds.label}</div>
                      {isAdmin && (
                        <Switch
                          checked={ds.enabled}
                          onCheckedChange={(checked) => handleUpdateSource(ds.source, { enabled: checked })}
                          disabled={updateDataSource.isPending}
                        />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-y-2 text-xs">
                        <span className="text-muted-foreground">API quota (today)</span>
                        <span className={quotaTone(pct)}>
                          {ds.quotaUsed.toLocaleString()} / {ds.quotaLimit.toLocaleString()} ({pct}%)
                        </span>
                      </div>
                      <Progress value={pct} className="h-2" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2">
                      <span className="text-xs text-muted-foreground">Frequency</span>
                      {isAdmin ? (
                        <Select
                          value={ds.syncFrequency}
                          onValueChange={(value) =>
                            handleUpdateSource(ds.source, {
                              syncFrequency: value as DataSourceSetting["syncFrequency"],
                            })
                          }
                        >
                          <SelectTrigger className="h-8 w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FREQUENCY_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-xs font-medium">
                          {FREQUENCY_OPTIONS.find((o) => o.value === ds.syncFrequency)?.label ?? ds.syncFrequency}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-y-2">
            <div>
              <CardTitle>Recent Sync Jobs</CardTitle>
              <CardDescription>Automatically refreshed every 5 seconds.</CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={handleExportJobs} disabled={!jobs || jobs.length === 0}>
              <Download className="h-4 w-4 mr-2" /> Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="Source" sortKey="source" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Status" sortKey="status" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <TableHead className="w-[30%]">Progress</TableHead>
                  <SortableHeader label="Started" sortKey="started" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Duration" sortKey="duration" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-8"><Skeleton className="h-8 w-full" /></TableCell></TableRow>
                ) : jobs?.length === 0 ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No sync history available.</TableCell></TableRow>
                ) : (
                  sorted.map((job) => (
                    <TableRow key={job.id}>
                      <TableCell className="font-medium capitalize">{job.source.replace(/_/g, " ")}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {job.status === "completed" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                          {job.status === "failed" && <AlertCircle className="h-4 w-4 text-destructive" />}
                          {(job.status === "running" || job.status === "pending") && <RefreshCw className="h-4 w-4 text-primary animate-spin" />}
                          <span className="capitalize text-sm">{job.status}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress value={job.progress || (job.status === "completed" ? 100 : 0)} className="h-2 flex-1" />
                          <span className="text-xs text-muted-foreground w-8">{job.progress ?? 0}%</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDistanceToNow(new Date(job.startedAt), { addSuffix: true })}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {job.completedAt
                          ? `${Math.round((new Date(job.completedAt).getTime() - new Date(job.startedAt).getTime()) / 1000)}s`
                          : "-"}
                      </TableCell>
                      <TableCell className="text-xs max-w-[200px] truncate">
                        {job.status === "failed" && job.errorMessage ? (
                          <span className="text-destructive" title={job.errorMessage}>{job.errorMessage}</span>
                        ) : job.status === "completed" ? (
                          <span className="text-muted-foreground">
                            {job.propertiesSynced ? `${job.propertiesSynced} updated ` : ""}
                            {job.newPropertiesFound ? `(${job.newPropertiesFound} new)` : ""}
                          </span>
                        ) : "-"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
