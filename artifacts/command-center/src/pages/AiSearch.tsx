import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  useGetAiVisibilityPortfolio,
  getGetAiVisibilityPortfolioQueryKey,
  useRunAiVisibilityChecks,
  useGetMe,
  type AiVisibilitySiteSummary,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useQueryClient } from "@tanstack/react-query";
import { Sparkles, RefreshCw, Download, ExternalLink, ArrowUpDown, EyeOff } from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from "recharts";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";

function scoreStyle(score: number | null): string {
  if (score == null) return "bg-muted text-muted-foreground border-border";
  if (score >= 75) return "bg-emerald-500/15 text-emerald-500 border-emerald-500/30";
  if (score >= 50) return "bg-amber-500/15 text-amber-500 border-amber-500/30";
  return "bg-destructive/15 text-destructive border-destructive/30";
}

type SortKey = "score" | "domain" | "requests" | "citations" | "bots";

export default function AiSearch() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const { data, isLoading } = useGetAiVisibilityPortfolio();
  const runChecks = useRunAiVisibilityChecks();

  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortAsc, setSortAsc] = useState(false);

  const handleRun = () => {
    runChecks.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetAiVisibilityPortfolioQueryKey() });
      },
    });
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(key === "domain");
    }
  };

  const sites = useMemo(() => {
    const rows = [...(data?.sites ?? [])];
    rows.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "score":
          cmp = (a.aiVisibilityScore ?? -1) - (b.aiVisibilityScore ?? -1);
          break;
        case "domain":
          cmp = a.domain.localeCompare(b.domain);
          break;
        case "requests":
          cmp = a.totalRequests7d - b.totalRequests7d;
          break;
        case "citations":
          cmp = a.citationRatePct - b.citationRatePct;
          break;
        case "bots":
          cmp = a.activeBots - b.activeBots;
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return rows;
  }, [data?.sites, sortKey, sortAsc]);

  const botChart = useMemo(
    () => (data?.byBot ?? []).map((b) => ({ name: b.label, requests: b.requests })),
    [data?.byBot],
  );

  const handleExport = () => {
    const downloaded = exportToCsv("ai-visibility", sites, [
      { header: "Domain", accessor: (r: AiVisibilitySiteSummary) => r.domain },
      {
        header: "AI Visibility Score",
        accessor: (r: AiVisibilitySiteSummary) => r.aiVisibilityScore ?? "",
      },
      { header: "AI Requests 7d", accessor: (r: AiVisibilitySiteSummary) => r.totalRequests7d },
      { header: "Active AI Bots", accessor: (r: AiVisibilitySiteSummary) => r.activeBots },
      { header: "AI Overview Citation %", accessor: (r: AiVisibilitySiteSummary) => r.citationRatePct },
      { header: "Invisible to AI", accessor: (r: AiVisibilitySiteSummary) => (r.invisible ? "yes" : "no") },
      { header: "Search Clicks 7d", accessor: (r: AiVisibilitySiteSummary) => r.clicks7d },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No AI visibility data matches the current filters.", variant: "destructive" });
    }
  };

  const BAR_COLORS = [
    "hsl(184 100% 40%)",
    "hsl(217 91% 60%)",
    "hsl(142 71% 45%)",
    "hsl(38 92% 50%)",
    "hsl(271 81% 56%)",
    "hsl(0 72% 51%)",
    "hsl(199 89% 48%)",
    "hsl(215 16% 47%)",
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Sparkles className="h-7 w-7" /> AI Search Visibility
          </h1>
          <p className="text-muted-foreground mt-2">
            How visible your sites are to AI assistants — crawler activity, AI Overview citations, and
            robots.txt / llms.txt readiness across the tracked cohort.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={!sites.length}>
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </Button>
          {isAdmin && (
            <Button onClick={handleRun} disabled={runChecks.isPending}>
              <RefreshCw className={`h-4 w-4 mr-2 ${runChecks.isPending ? "animate-spin" : ""}`} />
              Run Checks
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-[140px] w-full" />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Avg AI Score</div>
              <div className="text-2xl font-bold">{data?.avgScore ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Tracked Sites</div>
              <div className="text-2xl font-bold">{data?.trackedSites ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <EyeOff className="h-3 w-3" /> Invisible to AI
              </div>
              <div className="text-2xl font-bold">{data?.invisibleCount ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">AI Requests 7d</div>
              <div className="text-2xl font-bold">{(data?.totalRequests7d ?? 0).toLocaleString()}</div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">AI Crawler Requests by Bot (7d)</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[280px] w-full" />
          ) : botChart.length ? (
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={botChart} margin={{ top: 5, right: 20, left: 0, bottom: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                  <XAxis
                    dataKey="name"
                    angle={-30}
                    textAnchor="end"
                    height={60}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    interval={0}
                  />
                  <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                    formatter={(v: number) => [v.toLocaleString(), "Requests"]}
                  />
                  <Bar dataKey="requests" radius={[4, 4, 0, 0]}>
                    {botChart.map((_, i) => (
                      <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No AI crawler activity recorded yet.</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {isLoading ? (
            <Skeleton className="h-[400px] w-full" />
          ) : sites.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("domain")}>
                      Website <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("score")}>
                      AI Score <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("requests")}>
                      AI Requests 7d <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("bots")}>
                      Active Bots <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("citations")}>
                      AI Overview Cited <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sites.map((s) => (
                  <TableRow key={s.websiteId}>
                    <TableCell>
                      <Link href={`/ai-search/${s.websiteId}`} className="font-medium text-primary hover:underline inline-flex items-center gap-1">
                        {s.domain} <ExternalLink className="h-3 w-3" />
                      </Link>
                      {s.invisible && (
                        <Badge variant="outline" className="ml-2 text-xs bg-destructive/15 text-destructive border-destructive/30">
                          Invisible
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs ${scoreStyle(s.aiVisibilityScore)}`}>
                        {s.aiVisibilityScore ?? "—"}
                      </Badge>
                    </TableCell>
                    <TableCell>{s.totalRequests7d.toLocaleString()}</TableCell>
                    <TableCell>{s.activeBots} / 7</TableCell>
                    <TableCell>{s.citationRatePct}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No tracked sites yet.</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
