import { useMemo, useState } from "react";
import {
  useGetCompletedWorkReport,
  getGetCompletedWorkReportQueryKey,
  useGetPerformanceReport,
  getGetPerformanceReportQueryKey,
  useGetMarketingReport,
  getGetMarketingReportQueryKey,
  useGetReportPriorities,
  getGetReportPrioritiesQueryKey,
  useGetSerpCostReport,
  getGetSerpCostReportQueryKey,
  useGetCallReport,
  getGetCallReportQueryKey,
  type CallReportRow,
  type CompletedWorkItem,
  type MarketingBucket,
  type NeedsAttentionItem,
  type PerformerItem,
  type FocusItem,
  type GetMarketingReportGranularity,
  type SerpCostReportRow,
  type SerpCostRecentRun,
} from "@workspace/api-client-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import {
  Download,
  FileBarChart,
  CheckCircle2,
  TrendingUp,
  Megaphone,
  Target,
  AlertTriangle,
  DollarSign,
  PhoneCall,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

// ─── Shared helpers ──────────────────────────────────────────────────────────

type Period = "this_month" | "last_month" | "quarter" | "year" | "all";

const PERIOD_LABELS: Record<Period, string> = {
  this_month: "This month",
  last_month: "Last month",
  quarter: "This quarter",
  year: "This year",
  all: "All time",
};

function periodStart(period: Period, now: Date): Date | null {
  const y = now.getUTCFullYear();
  switch (period) {
    case "this_month":
      return new Date(Date.UTC(y, now.getUTCMonth(), 1));
    case "last_month":
      return new Date(Date.UTC(y, now.getUTCMonth() - 1, 1));
    case "quarter":
      return new Date(Date.UTC(y, Math.floor(now.getUTCMonth() / 3) * 3, 1));
    case "year":
      return new Date(Date.UTC(y, 0, 1));
    case "all":
      return null;
  }
}

function periodEnd(period: Period, now: Date): Date | null {
  if (period === "last_month") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
  return null;
}

function fmt(n: number): string {
  return n.toLocaleString();
}

function money(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function severityVariant(
  s: string,
): "default" | "secondary" | "destructive" | "outline" {
  if (s === "high") return "destructive";
  if (s === "medium") return "default";
  return "secondary";
}

function KpiTile({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
        {sub ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ─── Tab: Completed Work ─────────────────────────────────────────────────────

function CompletedWorkTable({ rows }: { rows: CompletedWorkItem[] }) {
  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    rows,
    {
      completed: (i) => i.completedAt,
      type: (i) => i.kind,
      title: (i) => i.title,
      domain: (i) => i.domain ?? "",
      by: (i) => i.reviewedBy ?? "",
    },
    { initialKey: "completed", initialDir: "desc" },
  );

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHeader
              className="w-full sm:w-[150px]"
              label="Completed"
              sortKey="completed"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              className="w-[110px]"
              label="Type"
              sortKey="type"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Title"
              sortKey="title"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Domain"
              sortKey="domain"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="By"
              sortKey="by"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((i) => (
            <TableRow key={i.id}>
              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                {format(parseISO(i.completedAt), "MMM d, HH:mm")}
              </TableCell>
              <TableCell>
                <Badge
                  variant={i.kind === "insight" ? "default" : "secondary"}
                  className="text-xs"
                >
                  {i.kind === "insight"
                    ? "Insight"
                    : i.kind === "recommendation_step"
                      ? "SEO step"
                      : "Reviewed"}
                </Badge>
              </TableCell>
              <TableCell className="text-sm">{i.title}</TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {i.domain ?? <span className="italic">Portfolio</span>}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {i.reviewedBy ?? <span className="italic">—</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function CompletedWorkTab() {
  const { toast } = useToast();
  const [period, setPeriod] = useState<Period>("this_month");
  const { data: items = [], isLoading } = useGetCompletedWorkReport({
    query: { queryKey: getGetCompletedWorkReportQueryKey() },
  });

  const now = new Date();
  const filtered = useMemo(() => {
    const start = periodStart(period, now);
    const end = periodEnd(period, now);
    return items.filter((i) => {
      const t = new Date(i.completedAt);
      if (start && t < start) return false;
      if (end && t >= end) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, period]);

  const insightCount = filtered.filter((i) => i.kind === "insight").length;
  const reviewCount = filtered.filter((i) => i.kind === "asset_review").length;
  const stepCount = filtered.filter(
    (i) => i.kind === "recommendation_step",
  ).length;

  const grouped = useMemo(() => {
    const map = new Map<string, CompletedWorkItem[]>();
    for (const i of filtered) {
      const key = format(parseISO(i.completedAt), "MMMM yyyy");
      const arr = map.get(key) ?? [];
      arr.push(i);
      map.set(key, arr);
    }
    return [...map.entries()];
  }, [filtered]);

  const handleExport = () => {
    const downloaded = exportToCsv("completed-work", filtered, [
      { header: "Completed", accessor: (i: CompletedWorkItem) => i.completedAt },
      { header: "Type", accessor: (i: CompletedWorkItem) => i.kind },
      { header: "Title", accessor: (i: CompletedWorkItem) => i.title },
      { header: "Domain", accessor: (i: CompletedWorkItem) => i.domain ?? "" },
      {
        header: "Category",
        accessor: (i: CompletedWorkItem) => i.category ?? "",
      },
      {
        header: "Priority",
        accessor: (i: CompletedWorkItem) => i.priority ?? "",
      },
      { header: "By", accessor: (i: CompletedWorkItem) => i.reviewedBy ?? "" },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No completed work matches the current filters.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
                <SelectItem key={p} value={p}>
                  {PERIOD_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant="outline"
          onClick={handleExport}
          disabled={filtered.length === 0}
        >
          <Download className="mr-2 h-4 w-4" /> Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Total completed" value={fmt(filtered.length)} />
        <KpiTile label="Insights done" value={fmt(insightCount)} />
        <KpiTile label="Assets reviewed & fixed" value={fmt(reviewCount)} />
        <KpiTile label="SEO steps done" value={fmt(stepCount)} />
      </div>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : grouped.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            No completed work in {PERIOD_LABELS[period].toLowerCase()}.
          </CardContent>
        </Card>
      ) : (
        grouped.map(([month, rows]) => (
          <Card key={month}>
            <CardHeader>
              <CardTitle className="text-base">{month}</CardTitle>
              <CardDescription>{rows.length} item(s)</CardDescription>
            </CardHeader>
            <CardContent>
              <CompletedWorkTable rows={rows} />
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}

// ─── Tab: Performance ────────────────────────────────────────────────────────

function PerformersTable({ items }: { items: PerformerItem[] }) {
  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    items,
    {
      domain: (w) => w.domain,
      clicks: (w) => w.clicks7d,
      change: (w) => w.clicksChange,
      health: (w) => w.healthScore,
    },
    { initialKey: "clicks", initialDir: "desc" },
  );

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHeader
              label="Domain"
              sortKey="domain"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Clicks"
              sortKey="clicks"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Δ%"
              sortKey="change"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Health"
              sortKey="health"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((w: PerformerItem) => (
            <TableRow key={w.websiteId}>
              <TableCell className="text-sm">{w.domain}</TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {fmt(w.clicks7d)}
              </TableCell>
              <TableCell
                className={`text-right text-sm tabular-nums ${
                  w.clicksChange >= 0
                    ? "text-emerald-500"
                    : "text-destructive"
                }`}
              >
                {w.clicksChange >= 0 ? "+" : ""}
                {w.clicksChange}%
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {w.healthScore}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function NeedsAttentionTable({ items }: { items: NeedsAttentionItem[] }) {
  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    items,
    {
      domain: (w) => w.domain,
      reason: (w) => w.reason,
      clicks: (w) => w.clicks7d,
      health: (w) => w.healthScore,
      avgPos: (w) => w.avgPosition,
    },
    { initialKey: "clicks", initialDir: "desc" },
  );

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHeader
              label="Domain"
              sortKey="domain"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Reason"
              sortKey="reason"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Clicks"
              sortKey="clicks"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Health"
              sortKey="health"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Avg pos."
              sortKey="avgPos"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((w: NeedsAttentionItem) => (
            <TableRow key={w.websiteId}>
              <TableCell className="text-sm">{w.domain}</TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {w.reason}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {fmt(w.clicks7d)}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {w.healthScore}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {w.avgPosition}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function PerformanceTab() {
  const { toast } = useToast();
  const { data, isLoading } = useGetPerformanceReport({
    query: { queryKey: getGetPerformanceReportQueryKey() },
  });

  const handleExport = () => {
    if (!data) return;
    const downloaded = exportToCsv("performance-needs-attention", data.needsAttention, [
      { header: "Domain", accessor: (w: NeedsAttentionItem) => w.domain },
      { header: "Reason", accessor: (w: NeedsAttentionItem) => w.reason },
      { header: "Clicks 7d", accessor: (w: NeedsAttentionItem) => w.clicks7d },
      { header: "Health", accessor: (w: NeedsAttentionItem) => w.healthScore },
      {
        header: "Avg Position",
        accessor: (w: NeedsAttentionItem) => w.avgPosition,
      },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No sites need attention right now.", variant: "destructive" });
    }
  };

  if (isLoading || !data) {
    return <Skeleton className="h-96 w-full" />;
  }

  const t = data.totals;

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button
          variant="outline"
          onClick={handleExport}
          disabled={data.needsAttention.length === 0}
        >
          <Download className="mr-2 h-4 w-4" /> Export needs-attention
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Digital assets" value={fmt(t.websites)} />
        <KpiTile label="Clicks (7d)" value={fmt(t.clicks7d)} />
        <KpiTile label="Impressions (7d)" value={fmt(t.impressions7d)} />
        <KpiTile label="Sessions (7d)" value={fmt(t.sessions7d)} />
        <KpiTile label="Avg CTR" value={`${t.avgCtr}%`} />
        <KpiTile label="Avg position" value={`${t.avgPosition}`} />
        <KpiTile label="Avg health" value={`${t.avgHealth}`} />
        <KpiTile
          label="Avg AI visibility"
          value={t.avgAiVisibility == null ? "—" : `${t.avgAiVisibility}`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sync status breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            {data.statusBreakdown.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No assets yet.
              </p>
            ) : (
              <div className="space-y-2">
                {data.statusBreakdown.map((s) => (
                  <div
                    key={s.status}
                    className="flex flex-wrap items-center justify-between gap-y-2 text-sm"
                  >
                    <span className="capitalize text-muted-foreground">
                      {s.status}
                    </span>
                    <span className="font-medium tabular-nums">{s.count}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top performers</CardTitle>
            <CardDescription>By clicks (7d)</CardDescription>
          </CardHeader>
          <CardContent>
            {data.topPerformers.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No data yet.
              </p>
            ) : (
              <PerformersTable items={data.topPerformers} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Bottom performers</CardTitle>
            <CardDescription>Lowest clicks (7d)</CardDescription>
          </CardHeader>
          <CardContent>
            {data.bottomPerformers.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No data yet.
              </p>
            ) : (
              <PerformersTable items={data.bottomPerformers} />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> Needs attention
          </CardTitle>
          <CardDescription>
            {data.needsAttention.length} asset(s) flagged
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.needsAttention.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Everything looks healthy — nothing needs attention.
            </p>
          ) : (
            <NeedsAttentionTable items={data.needsAttention} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Tab: Marketing ──────────────────────────────────────────────────────────

const GRANULARITIES: GetMarketingReportGranularity[] = [
  "week",
  "month",
  "quarter",
  "year",
];

function MarketingTab() {
  const { toast } = useToast();
  const [granularity, setGranularity] =
    useState<GetMarketingReportGranularity>("month");

  const { data, isLoading } = useGetMarketingReport(
    { granularity },
    { query: { queryKey: getGetMarketingReportQueryKey({ granularity }) } },
  );

  const handleExport = () => {
    if (!data) return;
    const downloaded = exportToCsv(`marketing-${granularity}`, data.buckets, [
      { header: "Period", accessor: (b: MarketingBucket) => b.period },
      { header: "Clicks", accessor: (b: MarketingBucket) => b.clicks },
      {
        header: "Impressions",
        accessor: (b: MarketingBucket) => b.impressions,
      },
      { header: "Sessions", accessor: (b: MarketingBucket) => b.sessions },
      {
        header: "Posts published",
        accessor: (b: MarketingBucket) => b.postsPublished,
      },
      {
        header: "Attributed sessions",
        accessor: (b: MarketingBucket) => b.attributedSessions,
      },
      {
        header: "Conversions",
        accessor: (b: MarketingBucket) => b.conversions,
      },
      { header: "Revenue", accessor: (b: MarketingBucket) => b.revenue },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No marketing data to export.", variant: "destructive" });
    }
  };

  const totals = data?.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Select
          value={granularity}
          onValueChange={(v) =>
            setGranularity(v as GetMarketingReportGranularity)
          }
        >
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GRANULARITIES.map((g) => (
              <SelectItem key={g} value={g} className="capitalize">
                By {g}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          onClick={handleExport}
          disabled={!data || data.buckets.length === 0}
        >
          <Download className="mr-2 h-4 w-4" /> Export CSV
        </Button>
      </div>

      {totals ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <KpiTile label="Search clicks" value={fmt(totals.clicks)} />
          <KpiTile label="Impressions" value={fmt(totals.impressions)} />
          <KpiTile label="Posts published" value={fmt(totals.postsPublished)} />
          <KpiTile
            label="Attributed revenue"
            value={money(totals.revenue)}
            sub={`${fmt(totals.conversions)} conversions`}
          />
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Search performance</CardTitle>
          <CardDescription>Clicks &amp; impressions over time</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[280px] w-full" />
          ) : !data || data.buckets.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              No search metrics available yet.
            </p>
          ) : (
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data.buckets}
                  margin={{ top: 5, right: 20, left: 0, bottom: 5 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    className="stroke-border"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="period"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    minTickGap={16}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                    formatter={(val: number, name: string) => [
                      fmt(val),
                      name === "clicks" ? "Clicks" : "Impressions",
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="impressions"
                    stroke="hsl(217 91% 60%)"
                    fill="hsl(217 91% 60% / 0.12)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="clicks"
                    stroke="hsl(184 100% 40%)"
                    fill="hsl(184 100% 40% / 0.18)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Published content &amp; attribution
          </CardTitle>
          <CardDescription>
            Posts published and attributed revenue per period
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[260px] w-full" />
          ) : !data || data.buckets.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              No published content or attribution data yet.
            </p>
          ) : (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={data.buckets}
                  margin={{ top: 5, right: 12, left: 0, bottom: 5 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    className="stroke-border"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="period"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    minTickGap={16}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => money(v)}
                    width={70}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                    formatter={(val: number, name: string) => {
                      if (name === "revenue") return [money(val), "Revenue"];
                      if (name === "postsPublished")
                        return [fmt(val), "Posts published"];
                      if (name === "conversions")
                        return [fmt(val), "Conversions"];
                      return [fmt(val), name];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar
                    yAxisId="left"
                    name="Posts published"
                    dataKey="postsPublished"
                    fill="hsl(184 100% 40%)"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    yAxisId="left"
                    name="Conversions"
                    dataKey="conversions"
                    fill="hsl(217 91% 60%)"
                    radius={[3, 3, 0, 0]}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    name="Revenue"
                    dataKey="revenue"
                    stroke="hsl(142 71% 45%)"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Tab: Next Month Priorities ──────────────────────────────────────────────

function PrioritiesTab() {
  const { data, isLoading } = useGetReportPriorities({
    query: { queryKey: getGetReportPrioritiesQueryKey() },
  });

  if (isLoading || !data) {
    return <Skeleton className="h-96 w-full" />;
  }

  const s = data.summary;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Target className="h-4 w-4" /> Priorities for {data.monthLabel}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {data.narrative}
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Completed (30d)" value={fmt(s.completedLast30d)} />
        <KpiTile
          label="Open high-priority"
          value={fmt(s.openHighPriorityInsights)}
        />
        <KpiTile label="Declining domains" value={fmt(s.decliningDomains)} />
        <KpiTile label="Needs attention" value={fmt(s.needsAttention)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Focus list</CardTitle>
          <CardDescription>
            Ranked by urgency from live portfolio signals
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.focusItems.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No urgent priorities — keep compounding what is working.
            </p>
          ) : (
            <ol className="space-y-3">
              {data.focusItems.map((f: FocusItem, idx: number) => (
                <li
                  key={`${f.kind}-${idx}`}
                  className="flex items-start gap-3 rounded-md border p-3"
                >
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{f.title}</span>
                      <Badge
                        variant={severityVariant(f.severity)}
                        className="text-xs"
                      >
                        {f.severity}
                      </Badge>
                      {f.domain ? (
                        <span className="text-xs text-muted-foreground">
                          {f.domain}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {f.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Search (SERP) cost ──────────────────────────────────────────────────────

function CostByDomainTable({
  rows,
  usd,
  usd4,
}: {
  rows: SerpCostReportRow[];
  usd: (n: number) => string;
  usd4: (n: number) => string;
}) {
  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    rows,
    {
      domain: (r) => r.domain,
      schedule: (r) => (r.enabled ? r.frequency : "off"),
      keywords: (r) => r.keywordCount,
      estMonthly: (r) => r.estimatedMonthlyCostUsd,
      actual: (r) => r.actualCostUsd,
      queries: (r) => r.actualQueries,
      lastRun: (r) => r.lastRunAt,
    },
    { initialKey: "estMonthly", initialDir: "desc" },
  );

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHeader
              label="Domain"
              sortKey="domain"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Schedule"
              sortKey="schedule"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
            <SortableHeader
              label="Keywords"
              sortKey="keywords"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Est. Monthly"
              sortKey="estMonthly"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Actual Spend"
              sortKey="actual"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Queries"
              sortKey="queries"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
              align="right"
            />
            <SortableHeader
              label="Last Run"
              sortKey="lastRun"
              activeKey={sortKey}
              dir={sortDir}
              onSort={toggleSort}
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r) => (
            <TableRow key={r.websiteId}>
              <TableCell className="font-medium">{r.domain}</TableCell>
              <TableCell>
                {r.enabled ? (
                  <Badge variant="secondary">{r.frequency}</Badge>
                ) : (
                  <Badge variant="outline">off</Badge>
                )}
              </TableCell>
              <TableCell className="text-right">{fmt(r.keywordCount)}</TableCell>
              <TableCell className="text-right">
                {r.enabled ? usd(r.estimatedMonthlyCostUsd) : "—"}
              </TableCell>
              <TableCell className="text-right">{usd4(r.actualCostUsd)}</TableCell>
              <TableCell className="text-right">{fmt(r.actualQueries)}</TableCell>
              <TableCell className="text-muted-foreground">
                {r.lastRunAt ? format(parseISO(r.lastRunAt), "MMM d, yyyy h:mm a") : "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function SearchCostTab() {
  const { toast } = useToast();
  const { data, isLoading } = useGetSerpCostReport({
    query: { queryKey: getGetSerpCostReportQueryKey() },
  });

  const usd = (n: number) =>
    n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const usd4 = (n: number) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;

  const handleExportDomains = () => {
    if (!data) return;
    const downloaded = exportToCsv("serp-cost-by-domain", data.perDomain, [
      { header: "Domain", accessor: (r: SerpCostReportRow) => r.domain },
      {
        header: "Schedule",
        accessor: (r: SerpCostReportRow) => (r.enabled ? r.frequency : "off"),
      },
      { header: "Keywords", accessor: (r: SerpCostReportRow) => String(r.keywordCount) },
      {
        header: "Est. Monthly Cost (USD)",
        accessor: (r: SerpCostReportRow) => r.estimatedMonthlyCostUsd.toFixed(2),
      },
      {
        header: "Actual Spend (USD)",
        accessor: (r: SerpCostReportRow) => r.actualCostUsd.toFixed(6),
      },
      { header: "Queries Run", accessor: (r: SerpCostReportRow) => String(r.actualQueries) },
      {
        header: "Last Run",
        accessor: (r: SerpCostReportRow) => r.lastRunAt ?? "",
      },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No SERP cost data to export.", variant: "destructive" });
    }
  };

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (!data) return null;

  const { totals, perDomain, recentRuns, costPerQueryUsd } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          SERP/Share-of-Voice spend via DataForSEO at {usd4(costPerQueryUsd)}/keyword.
          Estimates come from each domain&apos;s schedule; actuals are recorded per scan.
        </p>
        <Button
          variant="outline"
          onClick={handleExportDomains}
          disabled={perDomain.length === 0}
        >
          <Download className="mr-2 h-4 w-4" /> Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Est. monthly (scheduled)" value={usd(totals.estimatedMonthlyCostUsd)} />
        <KpiTile label="Actual spend (all time)" value={usd(totals.actualCostUsd)} />
        <KpiTile label="Queries run" value={fmt(totals.actualQueries)} />
        <KpiTile
          label="Scheduled domains"
          value={`${fmt(totals.scheduledDomains)} / ${fmt(totals.trackedDomains)}`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Cost by domain</CardTitle>
          <CardDescription>
            Estimated recurring monthly cost and actual spend recorded to date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {perDomain.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No tracked domains yet.
            </p>
          ) : (
            <CostByDomainTable rows={perDomain} usd={usd} usd4={usd4} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent runs</CardTitle>
          <CardDescription>Latest executed scans and their actual cost.</CardDescription>
        </CardHeader>
        <CardContent>
          {recentRuns.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No scans recorded yet.
            </p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Domain</TableHead>
                    <TableHead>Trigger</TableHead>
                    <TableHead className="text-right">Queries</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentRuns.map((r: SerpCostRecentRun, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-muted-foreground">
                        {format(parseISO(r.createdAt), "MMM d, yyyy h:mm a")}
                      </TableCell>
                      <TableCell>{r.domain ?? "Portfolio"}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{r.triggeredBy}</Badge>
                      </TableCell>
                      <TableCell className="text-right">{fmt(r.queries)}</TableCell>
                      <TableCell className="text-right">{usd4(r.costUsd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

// ─── Tab: Call Tracking ──────────────────────────────────────────────────────

type CallPeriod = 7 | 30 | 90;

function isoDaysAgo(days: number, now: Date): string {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return format(d, "yyyy-MM-dd");
}

function CallTrackingTab() {
  const { toast } = useToast();
  const [days, setDays] = useState<CallPeriod>(30);
  const now = useMemo(() => new Date(), []);
  const startDate = isoDaysAgo(days, now);
  const endDate = format(now, "yyyy-MM-dd");

  const params = { startDate, endDate };
  const { data, isLoading } = useGetCallReport(params, {
    query: { queryKey: getGetCallReportQueryKey(params) },
  });

  const rows = data?.rows ?? [];
  const totals = data?.accountTotals;

  const handleExport = () => {
    const downloaded = exportToCsv("call-tracking", rows, [
      { header: "Domain", accessor: (r: CallReportRow) => r.domain },
      { header: "Phone Number", accessor: (r: CallReportRow) => r.phoneNumber ?? "" },
      { header: "Inbound", accessor: (r: CallReportRow) => r.inbound ?? "" },
      { header: "Outbound", accessor: (r: CallReportRow) => r.outbound ?? "" },
      { header: "Total", accessor: (r: CallReportRow) => r.total ?? "" },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No call tracking data to export.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          {([7, 30, 90] as CallPeriod[]).map((d) => (
            <Button
              key={d}
              variant={days === d ? "default" : "outline"}
              size="sm"
              onClick={() => setDays(d)}
            >
              {d}d
            </Button>
          ))}
        </div>
        <Button variant="outline" onClick={handleExport} disabled={rows.length === 0}>
          <Download className="mr-2 h-4 w-4" /> Export CSV
        </Button>
      </div>

      {data && !data.available && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">
            {data.message ?? "Call tracking is unavailable."}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiTile label="Inbound (account)" value={fmt(totals?.inbound ?? 0)} />
        <KpiTile label="Outbound (account)" value={fmt(totals?.outbound ?? 0)} />
        <KpiTile label="Total (account)" value={fmt(totals?.total ?? 0)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Calls by asset</CardTitle>
          <CardDescription>
            Per-asset call volume for assets with a tracking number assigned.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : rows.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              No assets have a Twilio number assigned yet.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Domain</TableHead>
                  <TableHead>Number</TableHead>
                  <TableHead className="text-right">Inbound</TableHead>
                  <TableHead className="text-right">Outbound</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.websiteId}>
                    <TableCell className="text-sm">{r.domain}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {r.phoneNumber ?? "-"}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {r.inbound === null ? "—" : fmt(r.inbound)}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {r.outbound === null ? "—" : fmt(r.outbound)}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {r.total === null ? "—" : fmt(r.total)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function Reports() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
          <FileBarChart className="h-7 w-7" /> Reports
        </h1>
        <p className="mt-2 text-muted-foreground">
          Completed work, portfolio performance, marketing results, and where to
          focus next month — all built from live data.
        </p>
      </div>

      <Tabs defaultValue="completed">
        <TabsList>
          <TabsTrigger value="completed">
            <CheckCircle2 className="mr-1.5 h-4 w-4" /> Completed Work
          </TabsTrigger>
          <TabsTrigger value="performance">
            <TrendingUp className="mr-1.5 h-4 w-4" /> Performance
          </TabsTrigger>
          <TabsTrigger value="marketing">
            <Megaphone className="mr-1.5 h-4 w-4" /> Marketing
          </TabsTrigger>
          <TabsTrigger value="priorities">
            <Target className="mr-1.5 h-4 w-4" /> Next Month
          </TabsTrigger>
          <TabsTrigger value="search-cost">
            <DollarSign className="mr-1.5 h-4 w-4" /> Search Cost
          </TabsTrigger>
          <TabsTrigger value="call-tracking">
            <PhoneCall className="mr-1.5 h-4 w-4" /> Call Tracking
          </TabsTrigger>
        </TabsList>

        <TabsContent value="completed" className="mt-6">
          <CompletedWorkTab />
        </TabsContent>
        <TabsContent value="performance" className="mt-6">
          <PerformanceTab />
        </TabsContent>
        <TabsContent value="marketing" className="mt-6">
          <MarketingTab />
        </TabsContent>
        <TabsContent value="priorities" className="mt-6">
          <PrioritiesTab />
        </TabsContent>
        <TabsContent value="search-cost" className="mt-6">
          <SearchCostTab />
        </TabsContent>
        <TabsContent value="call-tracking" className="mt-6">
          <CallTrackingTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
