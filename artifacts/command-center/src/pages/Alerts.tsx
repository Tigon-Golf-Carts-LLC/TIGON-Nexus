import { useState } from "react";
import {
  useListAlerts,
  getListAlertsQueryKey,
  useAcknowledgeAlert,
  useResolveAlert,
  useFireTestAlert,
  useRunAlertDetection,
  useGetMe,
  type Alert,
  type AlertSeverity,
  type AlertStatus,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { Bell, Check, CheckCheck, Play, Download, ShieldAlert } from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";
import {
  getGetUnreadNotificationCountQueryKey,
  getListNotificationsQueryKey,
} from "@workspace/api-client-react";

const SEVERITY_TONE: Record<AlertSeverity, string> = {
  critical: "bg-destructive/15 text-destructive border-destructive/40",
  high: "bg-orange-500/15 text-orange-500 border-orange-500/40",
  medium: "bg-amber-500/15 text-amber-500 border-amber-500/40",
  low: "bg-sky-500/15 text-sky-500 border-sky-500/40",
  info: "bg-muted text-muted-foreground border-border",
};

const STATUS_TONE: Record<AlertStatus, string> = {
  open: "bg-destructive/10 text-destructive border-destructive/30",
  acknowledged: "bg-amber-500/10 text-amber-500 border-amber-500/30",
  resolved: "bg-emerald-500/10 text-emerald-500 border-emerald-500/30",
};

const TYPE_LABEL: Record<string, string> = {
  anomaly_clicks: "Clicks anomaly",
  anomaly_impressions: "Impressions anomaly",
  anomaly_sessions: "Sessions anomaly",
  traffic_drop: "Traffic drop",
  index_drop: "Index drop",
  manual_action: "Manual action",
  security_issue: "Security issue",
  merchant_disapproval: "Merchant disapproval",
  connection_broken: "Connection broken",
  post_failed: "Post failed",
  uptime_down: "Uptime down",
  ssl_expiring: "SSL expiring",
  ingestion_stalled: "Ingestion stalled",
  test: "Test",
};

const SEVERITY_OPTIONS: AlertSeverity[] = ["critical", "high", "medium", "low", "info"];
const STATUS_OPTIONS: AlertStatus[] = ["open", "acknowledged", "resolved"];
const TYPE_OPTIONS = Object.keys(TYPE_LABEL);

function typeLabel(type: string): string {
  return TYPE_LABEL[type] ?? type.replace(/_/g, " ");
}

export default function Alerts() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const [status, setStatus] = useState<AlertStatus | "all">("all");
  const [severity, setSeverity] = useState<AlertSeverity | "all">("all");
  const [type, setType] = useState<string>("all");
  const [testSeverity, setTestSeverity] = useState<AlertSeverity>("info");

  const params = {
    ...(status !== "all" ? { status } : {}),
    ...(severity !== "all" ? { severity } : {}),
    ...(type !== "all" ? { type } : {}),
    limit: 200,
  };

  const { data: alerts, isLoading } = useListAlerts(params, {
    query: {
      refetchInterval: 15000,
      queryKey: getListAlertsQueryKey(params),
    },
  });

  const acknowledge = useAcknowledgeAlert();
  const resolve = useResolveAlert();
  const fireTest = useFireTestAlert();
  const runDetection = useRunAlertDetection();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: getListAlertsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetUnreadNotificationCountQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListNotificationsQueryKey() });
  };

  const handleAcknowledge = (a: Alert) => {
    acknowledge.mutate(
      { id: a.id },
      {
        onSuccess: () => {
          toast({ title: "Alert acknowledged" });
          refresh();
        },
        onError: (err: any) =>
          toast({ title: "Failed to acknowledge", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleResolve = (a: Alert) => {
    resolve.mutate(
      { id: a.id },
      {
        onSuccess: () => {
          toast({ title: "Alert resolved" });
          refresh();
        },
        onError: (err: any) =>
          toast({ title: "Failed to resolve", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleTest = () => {
    fireTest.mutate(
      { data: { severity: testSeverity } },
      {
        onSuccess: () => {
          toast({ title: "Test alert fired", description: `Severity: ${testSeverity}` });
          refresh();
        },
        onError: (err: any) =>
          toast({ title: "Failed to fire test alert", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleRunDetection = () => {
    runDetection.mutate(
      undefined as any,
      {
        onSuccess: (res) => {
          toast({
            title: "Detection complete",
            description: `${res.alertsCreated} new alert(s): ${res.anomaliesFound} anomalies, ${res.criticalFound} critical.`,
          });
          refresh();
        },
        onError: (err: any) =>
          toast({ title: "Detection failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    alerts ?? [],
    {
      severity: (a) => a.severity,
      type: (a) => typeLabel(a.type),
      title: (a) => a.title,
      site: (a) => a.websiteDomain ?? "Portfolio",
      status: (a) => a.status,
      when: (a) => a.createdAt,
    },
    { initialKey: "when", initialDir: "desc" },
  );

  const handleExport = () => {
    const downloaded = exportToCsv("alerts", alerts ?? [], [
      { header: "Type", accessor: (a) => typeLabel(a.type) },
      { header: "Severity", accessor: (a) => a.severity },
      { header: "Status", accessor: (a) => a.status },
      { header: "Website", accessor: (a) => a.websiteDomain ?? "Portfolio" },
      { header: "Title", accessor: (a) => a.title },
      { header: "Message", accessor: (a) => a.message },
      { header: "Created", accessor: (a) => a.createdAt },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No alerts match the current filters.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <ShieldAlert className="h-7 w-7" /> Alerts
          </h1>
          <p className="text-muted-foreground mt-2">
            Anomalies, critical issues, and uptime events across the portfolio.
          </p>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <Select value={testSeverity} onValueChange={(v) => setTestSeverity(v as AlertSeverity)}>
              <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SEVERITY_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={handleTest} disabled={fireTest.isPending}>
              <Bell className="h-4 w-4 mr-2" /> Test alert
            </Button>
            <Button onClick={handleRunDetection} disabled={runDetection.isPending}>
              <Play className="h-4 w-4 mr-2" /> {runDetection.isPending ? "Running…" : "Run detection"}
            </Button>
          </div>
        )}
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <CardTitle>Alert history</CardTitle>
              <CardDescription>Auto-refreshes every 15 seconds.</CardDescription>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Select value={status} onValueChange={(v) => setStatus(v as AlertStatus | "all")}>
                <SelectTrigger className="h-9 w-36"><SelectValue placeholder="Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={severity} onValueChange={(v) => setSeverity(v as AlertSeverity | "all")}>
                <SelectTrigger className="h-9 w-36"><SelectValue placeholder="Severity" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All severities</SelectItem>
                  {SEVERITY_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="h-9 w-44"><SelectValue placeholder="Type" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {TYPE_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>{typeLabel(t)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={handleExport} disabled={!alerts || alerts.length === 0}>
                <Download className="h-4 w-4 mr-2" /> CSV
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="Severity" sortKey="severity" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Type" sortKey="type" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Alert" sortKey="title" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Site" sortKey="site" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Status" sortKey="status" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="When" sortKey="when" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={7} className="text-center py-8"><Skeleton className="h-8 w-full" /></TableCell></TableRow>
                ) : !alerts || alerts.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No alerts match these filters.</TableCell></TableRow>
                ) : (
                  sorted.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${SEVERITY_TONE[a.severity]}`}>{a.severity}</Badge>
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{typeLabel(a.type)}</TableCell>
                      <TableCell className="max-w-[340px]">
                        <div className="font-medium text-sm">{a.title}</div>
                        <div className="text-xs text-muted-foreground line-clamp-2">{a.message}</div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                        {a.websiteDomain ?? "Portfolio"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_TONE[a.status]}`}>{a.status}</Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {a.status === "open" && (
                          <Button variant="ghost" size="sm" onClick={() => handleAcknowledge(a)} disabled={acknowledge.isPending}>
                            <Check className="h-4 w-4 mr-1" /> Ack
                          </Button>
                        )}
                        {a.status !== "resolved" && (
                          <Button variant="ghost" size="sm" onClick={() => handleResolve(a)} disabled={resolve.isPending}>
                            <CheckCheck className="h-4 w-4 mr-1" /> Resolve
                          </Button>
                        )}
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
