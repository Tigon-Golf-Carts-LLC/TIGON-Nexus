import { useGetAiUsage, getGetAiUsageQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { format, parseISO } from "date-fns";
import { Coins, Database, Cpu, Download } from "lucide-react";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

export default function AiUsage() {
  const { toast } = useToast();
  const { data: usage, isLoading } = useGetAiUsage({
    query: { queryKey: getGetAiUsageQueryKey() }
  });

  const recentRuns = usage?.recentRuns ?? [];
  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    recentRuns,
    {
      time: (r) => r.createdAt,
      scope: (r) => r.scope,
      trigger: (r) => r.triggeredBy,
      model: (r) => r.model,
      tokens: (r) => r.inputTokens,
      cost: (r) => r.costUsd,
    },
    { initialKey: "time", initialDir: "desc" },
  );

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <Skeleton className="h-10 w-48" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!usage) {
    return <div>Failed to load usage data.</div>;
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">AI Usage</h1>
        <p className="text-muted-foreground mt-2">Monitor token consumption and costs for AI intelligence.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Cpu className="h-4 w-4" /> Total Runs
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{usage.totalRuns.toLocaleString()}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Database className="h-4 w-4" /> Input Tokens
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{usage.totalInputTokens.toLocaleString()}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Database className="h-4 w-4" /> Output Tokens
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{usage.totalOutputTokens.toLocaleString()}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Coins className="h-4 w-4" /> Total Cost
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">${usage.totalCostUsd.toFixed(4)}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-y-2">
            <div>
              <CardTitle>Recent Runs</CardTitle>
              <CardDescription>Detailed log of recent LLM invocations.</CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const downloaded = exportToCsv("ai-usage-runs", usage.recentRuns, [
                  { header: "Time", accessor: (r) => r.createdAt },
                  { header: "Scope", accessor: (r) => r.scope },
                  { header: "Triggered By", accessor: (r) => r.triggeredBy },
                  { header: "Model", accessor: (r) => r.model },
                  { header: "Input Tokens", accessor: (r) => r.inputTokens },
                  { header: "Output Tokens", accessor: (r) => r.outputTokens },
                  { header: "Cost USD", accessor: (r) => r.costUsd },
                ]);
                if (!downloaded) {
                  toast({ title: "Nothing to export", description: "No AI usage runs to export.", variant: "destructive" });
                }
              }}
              disabled={usage.recentRuns.length === 0}
            >
              <Download className="h-4 w-4 mr-2" /> Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHeader label="Time" sortKey="time" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                <SortableHeader label="Scope" sortKey="scope" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                <SortableHeader label="Trigger" sortKey="trigger" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                <SortableHeader label="Model" sortKey="model" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                <SortableHeader label="Tokens (In/Out)" sortKey="tokens" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
                <SortableHeader label="Cost" sortKey="cost" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">No recent runs.</TableCell>
                </TableRow>
              ) : (
                sorted.map(run => (
                  <TableRow key={run.id}>
                    <TableCell className="whitespace-nowrap">{format(parseISO(run.createdAt), "MMM d, HH:mm:ss")}</TableCell>
                    <TableCell><Badge variant="outline">{run.scope}</Badge></TableCell>
                    <TableCell>{run.triggeredBy}</TableCell>
                    <TableCell className="text-xs">{run.model}</TableCell>
                    <TableCell className="text-right text-xs">
                      {run.inputTokens} / {run.outputTokens}
                    </TableCell>
                    <TableCell className="text-right font-medium text-emerald-500">
                      ${run.costUsd.toFixed(5)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}