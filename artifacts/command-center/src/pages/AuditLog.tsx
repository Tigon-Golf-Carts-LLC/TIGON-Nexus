import { useMemo, useState } from "react";
import {
  useListAuditLogs,
  getListAuditLogsQueryKey,
  type AuditLog,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { format, parseISO } from "date-fns";
import { Download, ScrollText } from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

const ENTITY_TYPES = [
  "connection",
  "sync_job",
  "social_post",
  "user",
  "data_source",
] as const;

function entityLabel(value: string): string {
  return value.replace(/_/g, " ");
}

function actionVariant(action: string): "default" | "secondary" | "destructive" | "outline" {
  if (action.includes("disconnected") || action.includes("failed") || action.includes("dismissed")) {
    return "destructive";
  }
  if (action.includes("published") || action.includes("completed") || action.includes("reconnected")) {
    return "default";
  }
  return "secondary";
}

export default function AuditLog() {
  const [entityType, setEntityType] = useState<string>("all");
  const [actionFilter, setActionFilter] = useState<string>("");
  const { toast } = useToast();

  const { data: logs = [], isLoading } = useListAuditLogs(
    {
      entityType: entityType === "all" ? undefined : entityType,
      limit: 500,
    },
    { query: { queryKey: getListAuditLogsQueryKey({ entityType, limit: 500 }) } },
  );

  const filtered = useMemo(() => {
    const needle = actionFilter.trim().toLowerCase();
    if (!needle) return logs;
    return logs.filter(
      (l) =>
        l.action.toLowerCase().includes(needle) ||
        l.summary.toLowerCase().includes(needle),
    );
  }, [logs, actionFilter]);

  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    filtered,
    {
      time: (l) => l.createdAt,
      actor: (l) => l.actorEmail ?? "system",
      action: (l) => l.action,
      entity: (l) => l.entityType,
      summary: (l) => l.summary,
    },
    { initialKey: "time", initialDir: "desc" },
  );

  const handleExport = () => {
    const downloaded = exportToCsv("audit-log", filtered, [
      { header: "Timestamp", accessor: (l: AuditLog) => l.createdAt },
      { header: "Actor", accessor: (l: AuditLog) => l.actorEmail ?? "system" },
      { header: "Action", accessor: (l: AuditLog) => l.action },
      { header: "Entity Type", accessor: (l: AuditLog) => l.entityType },
      { header: "Entity ID", accessor: (l: AuditLog) => l.entityId ?? "" },
      { header: "Summary", accessor: (l: AuditLog) => l.summary },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No audit events match the current filters.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <ScrollText className="h-7 w-7" /> Audit Log
          </h1>
          <p className="text-muted-foreground mt-2">
            A record of connections, syncs, published posts, and role changes.
          </p>
        </div>
        <Button variant="outline" onClick={handleExport} disabled={filtered.length === 0}>
          <Download className="h-4 w-4 mr-2" /> Export CSV
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <CardTitle>Activity</CardTitle>
              <CardDescription>
                {isLoading ? "Loading…" : `${filtered.length} event(s)`}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="search"
                placeholder="Filter by action or summary…"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="h-9 w-full sm:w-[240px] rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
              <Select value={entityType} onValueChange={setEntityType}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All entities</SelectItem>
                  {ENTITY_TYPES.map((t) => (
                    <SelectItem key={t} value={t} className="capitalize">
                      {entityLabel(t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="Time" sortKey="time" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" className="w-full sm:w-[180px]" />
                  <SortableHeader label="Actor" sortKey="actor" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Action" sortKey="action" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Entity" sortKey="entity" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Summary" sortKey="summary" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8">
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ) : filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                      No audit events match your filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  sorted.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                        {format(parseISO(log.createdAt), "MMM d, HH:mm")}
                      </TableCell>
                      <TableCell className="text-sm">
                        {log.actorEmail ?? (
                          <span className="text-muted-foreground italic">system</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={actionVariant(log.action)} className="font-mono text-xs">
                          {log.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm capitalize text-muted-foreground">
                        {entityLabel(log.entityType)}
                        {log.entityId ? (
                          <span className="text-xs"> #{log.entityId}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-sm">{log.summary}</TableCell>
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
