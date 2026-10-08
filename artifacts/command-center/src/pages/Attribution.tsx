import { useState } from "react";
import {
  useGetAttribution,
  useRegenerateAttribution,
  getGetAttributionQueryKey,
  useGetMe,
  type AttributionReportPeriod,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { exportToCsv } from "@/lib/exportCsv";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";
import {
  Link2,
  Download,
  RefreshCw,
  TrendingUp,
  MousePointerClick,
  DollarSign,
  Target,
} from "lucide-react";

const PERIODS: { value: AttributionReportPeriod; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
];

const PLATFORM_LABELS: Record<string, string> = {
  meta: "Meta",
  x: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};

function money(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function KpiTile({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Icon className="h-4 w-4 text-primary" />
          {label}
        </div>
        <div className="mt-2 text-2xl font-bold">{value}</div>
        {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
      </CardContent>
    </Card>
  );
}

export default function Attribution() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const [period, setPeriod] = useState<AttributionReportPeriod>("30d");
  const [platform, setPlatform] = useState<string>("all");

  const { data: report, isLoading } = useGetAttribution({
    period,
    ...(platform === "all" ? {} : { platform }),
  });
  const regenerate = useRegenerateAttribution();

  function handleRegenerate() {
    regenerate.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetAttributionQueryKey() });
        toast({ title: "Attribution regenerated", description: "Seeded analytics refreshed." });
      },
      onError: () => toast({ title: "Regenerate failed", variant: "destructive" }),
    });
  }

  function exportPosts() {
    if (!report) return;
    const downloaded = exportToCsv("attribution-top-posts", report.topPosts, [
      { header: "Post ID", accessor: (r) => r.postId },
      { header: "Title", accessor: (r) => r.title },
      { header: "Status", accessor: (r) => r.status },
      { header: "Campaign", accessor: (r) => r.campaign },
      { header: "Platforms", accessor: (r) => r.platforms.join(" | ") },
      { header: "Sessions", accessor: (r) => r.sessions },
      { header: "Conversions", accessor: (r) => r.conversions },
      { header: "Revenue", accessor: (r) => r.revenue },
      { header: "Conv. Rate %", accessor: (r) => r.conversionRatePct },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No posts to export.", variant: "destructive" });
    }
  }

  const totals = report?.totals;

  const {
    sorted: sortedByPlatform,
    sortKey: platformSortKey,
    sortDir: platformSortDir,
    toggleSort: togglePlatformSort,
  } = useSortableTable(
    report?.byPlatform ?? [],
    {
      platform: (p) => PLATFORM_LABELS[p.platform] ?? p.platform,
      posts: (p) => p.posts,
      sessions: (p) => p.sessions,
      conversions: (p) => p.conversions,
      conversionRatePct: (p) => p.conversionRatePct,
      revenue: (p) => p.revenue,
      revenuePerPost: (p) => p.revenuePerPost,
      revenuePerSession: (p) => p.revenuePerSession,
    },
    { initialKey: "revenue", initialDir: "desc" },
  );

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Link2 className="h-6 w-6 text-primary" /> UTM Attribution
          </h1>
          <p className="text-sm text-muted-foreground">
            Sessions, conversions, and revenue attributed to published social posts via
            UTM-tagged links.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Select value={period} onValueChange={(v) => setPeriod(v as AttributionReportPeriod)}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={platform} onValueChange={setPlatform}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All platforms</SelectItem>
              {Object.entries(PLATFORM_LABELS).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={exportPosts} disabled={!report || report.topPosts.length === 0}>
            <Download className="h-4 w-4 mr-1" /> Export
          </Button>
          {isAdmin && (
            <Button onClick={handleRegenerate} disabled={regenerate.isPending}>
              <RefreshCw className={`h-4 w-4 mr-1 ${regenerate.isPending ? "animate-spin" : ""}`} />
              Regenerate
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiTile
            icon={MousePointerClick}
            label="Sessions"
            value={(totals?.sessions ?? 0).toLocaleString()}
            sub={`${totals?.posts ?? 0} attributed posts`}
          />
          <KpiTile
            icon={Target}
            label="Conversions"
            value={(totals?.conversions ?? 0).toLocaleString()}
            sub={`${totals?.conversionRatePct ?? 0}% conv. rate`}
          />
          <KpiTile
            icon={DollarSign}
            label="Revenue"
            value={money(totals?.revenue ?? 0)}
          />
          <KpiTile
            icon={TrendingUp}
            label="Revenue / post"
            value={money(
              totals && totals.posts > 0 ? totals.revenue / totals.posts : 0,
            )}
          />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Platform ROI</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !report || report.byPlatform.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No attribution data yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <SortableHeader
                      label="Platform"
                      sortKey="platform"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="left"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Posts"
                      sortKey="posts"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Sessions"
                      sortKey="sessions"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Conversions"
                      sortKey="conversions"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Conv. Rate"
                      sortKey="conversionRatePct"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Revenue"
                      sortKey="revenue"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Rev / Post"
                      sortKey="revenuePerPost"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2 pr-4"
                    />
                    <SortableHeader
                      label="Rev / Session"
                      sortKey="revenuePerSession"
                      activeKey={platformSortKey}
                      dir={platformSortDir}
                      onSort={togglePlatformSort}
                      align="right"
                      className="py-2"
                    />
                  </tr>
                </thead>
                <tbody>
                  {sortedByPlatform.map((p) => (
                    <tr key={p.platform} className="border-b border-border/50">
                      <td className="py-2 pr-4 font-medium">
                        {PLATFORM_LABELS[p.platform] ?? p.platform}
                      </td>
                      <td className="py-2 pr-4 text-right">{p.posts.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right">{p.sessions.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right">{p.conversions.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right">{p.conversionRatePct}%</td>
                      <td className="py-2 pr-4 text-right text-emerald-500 font-medium">
                        {money(p.revenue)}
                      </td>
                      <td className="py-2 pr-4 text-right">{money(p.revenuePerPost)}</td>
                      <td className="py-2 text-right">{money(p.revenuePerSession)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Top Performing Posts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : !report || report.topPosts.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No posts yet.</p>
            ) : (
              report.topPosts.slice(0, 10).map((p) => (
                <div
                  key={p.postId}
                  className="flex items-start justify-between gap-3 border-b border-border/50 pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{p.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline" className="text-[10px]">{p.campaign}</Badge>
                      <span>{p.platforms.map((x) => PLATFORM_LABELS[x] ?? x).join(", ")}</span>
                      <span>{p.sessions.toLocaleString()} sessions</span>
                      <span>{p.conversions.toLocaleString()} conv.</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-semibold text-emerald-500">{money(p.revenue)}</div>
                    <div className="text-xs text-muted-foreground">{p.conversionRatePct}% rate</div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">By Campaign</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : !report || report.byCampaign.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No campaigns yet.</p>
            ) : (
              report.byCampaign.slice(0, 10).map((c) => (
                <div
                  key={c.campaign}
                  className="flex items-start justify-between gap-3 border-b border-border/50 pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{c.campaign}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{c.posts.toLocaleString()} posts</span>
                      <span>{c.sessions.toLocaleString()} sessions</span>
                      <span>{c.conversions.toLocaleString()} conv.</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-semibold text-emerald-500">{money(c.revenue)}</div>
                    <div className="text-xs text-muted-foreground">{c.conversionRatePct}% rate</div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
