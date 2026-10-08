import { useState, useMemo } from "react";
import { Link } from "wouter";
import { 
  useGetPortfolioSummary, 
  useGetPortfolioMovers, 
  useListWebsites,
  useListDiscoveries,
  useGetUptimeSummary,
  getGetUptimeSummaryQueryKey
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowUpRight, ArrowDownRight, ArrowUp, ArrowDown, Search, Star, Globe, Radar, ChevronRight, Link2, Download } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useToggleWebsiteStar } from "@workspace/api-client-react";
import { AiInsights } from "@/components/AiInsights";
import { gscHealth, HealthCell } from "@/components/HealthCell";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { websitePath } from "@/lib/websiteSlug";

export default function Dashboard() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [showStarred, setShowStarred] = useState(false);
  const [sortBy, setSortBy] = useState<"clicks7d" | "impressions7d" | "avgPosition7d" | "gscHealth" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const { data: summary, isLoading: isLoadingSummary } = useGetPortfolioSummary();
  const { data: movers, isLoading: isLoadingMovers } = useGetPortfolioMovers();
  const { data: discoveries } = useListDiscoveries();
  const newDiscoveriesCount = discoveries?.filter(d => d.status === 'new').length || 0;
  
  const { data: websites = [], isLoading: isLoadingWebsites } = useListWebsites({
    search: search || undefined,
    starred: showStarred || undefined,
  });

  const { data: uptimeSummary } = useGetUptimeSummary({
    query: { queryKey: getGetUptimeSummaryQueryKey() },
  });
  const uptimeByWebsite = useMemo(() => {
    const map = new Map<number, number>();
    for (const u of uptimeSummary ?? []) map.set(u.websiteId, u.uptimePct);
    return map;
  }, [uptimeSummary]);

  const queryClient = useQueryClient();
  const toggleStar = useToggleWebsiteStar();

  const handleToggleStar = (websiteId: number) => {
    toggleStar.mutate(
      { websiteId },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ["useListWebsites"] });
        }
      }
    );
  };

  const handleSort = (key: "clicks7d" | "impressions7d" | "avgPosition7d" | "gscHealth") => {
    if (sortBy === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      setSortDir("desc");
    }
  };

  const sortedWebsites = useMemo(() => {
    if (!sortBy) return websites;
    // "gscHealth" is a computed signal (no fabricated default) — sort by it
    // client-side and always sink sites with no Search Console data to the
    // bottom regardless of direction, so "—" rows never outrank real numbers.
    if (sortBy === "gscHealth") {
      return [...websites].sort((a, b) => {
        const av = gscHealth(a);
        const bv = gscHealth(b);
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return sortDir === "asc" ? av - bv : bv - av;
      });
    }
    const val = (w: (typeof websites)[number]) => {
      switch (sortBy) {
        case "clicks7d": return w.clicks7d ?? 0;
        case "impressions7d": return w.impressions7d ?? 0;
        case "avgPosition7d": return Number(w.avgPosition7d ?? 0);
        default: return 0;
      }
    };
    return [...websites].sort((a, b) => (sortDir === "asc" ? val(a) - val(b) : val(b) - val(a)));
  }, [websites, sortBy, sortDir]);

  const SortHeader = ({ label, sortKey }: { label: string; sortKey: "clicks7d" | "impressions7d" | "avgPosition7d" | "gscHealth" }) => (
    <button
      type="button"
      onClick={() => handleSort(sortKey)}
      className="inline-flex items-center gap-1 ml-auto hover:text-foreground transition-colors"
    >
      {label}
      {sortBy === sortKey && (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
    </button>
  );

  return (
    <div className="space-y-6">
      {newDiscoveriesCount > 0 && (
        <Card className="bg-primary/10 border-primary/20 shadow-none">
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/20 rounded-full">
                <Radar className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold text-primary">New Properties Discovered</h3>
                <p className="text-sm text-primary/80">We found {newDiscoveriesCount} new website{newDiscoveriesCount === 1 ? '' : 's'} on your connected platforms.</p>
              </div>
            </div>
            <Button asChild size="sm">
              <Link href="/discoveries">
                Review <ChevronRight className="h-4 w-4 ml-1" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Portfolio Overview</h1>
      </div>

      <AiInsights scope="portfolio" />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Websites</CardTitle>
            <Globe className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isLoadingSummary ? <Skeleton className="h-7 w-20" /> : (
              <div className="text-2xl font-bold">{summary?.totalWebsites ?? 0}</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Clicks (7d)</CardTitle>
            <ArrowUpRight className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            {isLoadingSummary ? <Skeleton className="h-7 w-20" /> : (
              <>
                <div className="text-2xl font-bold">{summary?.totalClicks7d?.toLocaleString() ?? 0}</div>
                <p className="text-xs text-muted-foreground">
                  {summary?.clicksChange ? (summary.clicksChange > 0 ? "+" : "") + summary.clicksChange.toFixed(1) + "%" : "0%"} from last week
                </p>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg CTR (7d)</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoadingSummary ? <Skeleton className="h-7 w-20" /> : (
              <div className="text-2xl font-bold">{summary?.avgCtr7d?.toFixed(2) ?? 0}%</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Connections</CardTitle>
            <Link2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isLoadingSummary ? <Skeleton className="h-7 w-20" /> : (
              <div className="text-2xl font-bold">{summary?.activeConnections ?? 0}</div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-emerald-500 flex items-center gap-2">
              <ArrowUpRight className="h-5 w-5" /> Top Gainers
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoadingMovers ? <Skeleton className="h-32 w-full" /> : (
              <div className="space-y-4">
                {movers?.gainers?.map(site => (
                  <div key={site.websiteId} className="flex flex-wrap items-center justify-between gap-y-2">
                    <div>
                      <Link href={websitePath(site.websiteId, site.domain)} className="font-medium hover:underline">
                        {site.domain}
                      </Link>
                      <div className="text-xs text-muted-foreground">{site.clicks7d} clicks</div>
                    </div>
                    <Badge variant="outline" className="text-emerald-500 border-emerald-500/20 bg-emerald-500/10">
                      +{site.clicksChange}%
                    </Badge>
                  </div>
                ))}
                {!movers?.gainers?.length && <div className="text-sm text-muted-foreground">No data available</div>}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-destructive flex items-center gap-2">
              <ArrowDownRight className="h-5 w-5" /> Top Losers
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoadingMovers ? <Skeleton className="h-32 w-full" /> : (
              <div className="space-y-4">
                {movers?.losers?.map(site => (
                  <div key={site.websiteId} className="flex flex-wrap items-center justify-between gap-y-2">
                    <div>
                      <Link href={websitePath(site.websiteId, site.domain)} className="font-medium hover:underline">
                        {site.domain}
                      </Link>
                      <div className="text-xs text-muted-foreground">{site.clicks7d} clicks</div>
                    </div>
                    <Badge variant="outline" className="text-destructive border-destructive/20 bg-destructive/10">
                      {site.clicksChange}%
                    </Badge>
                  </div>
                ))}
                {!movers?.losers?.length && <div className="text-sm text-muted-foreground">No data available</div>}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-y-2">
            <CardTitle>Fleet Directory</CardTitle>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const downloaded = exportToCsv("fleet-directory", sortedWebsites, [
                    { header: "Domain", accessor: (w) => w.domain },
                    { header: "Status", accessor: (w) => w.dataStatus },
                    { header: "GSC Health", accessor: (w) => gscHealth(w) ?? "—" },
                    { header: "CF Threats Blocked (7d)", accessor: (w) => w.cfThreatsBlocked7d ?? "—" },
                    { header: "CF Requests (7d)", accessor: (w) => w.cfRequests7d ?? "—" },
                    { header: "Clicks (7d)", accessor: (w) => w.clicks7d },
                    { header: "Impressions (7d)", accessor: (w) => w.impressions7d },
                    { header: "CTR (7d)", accessor: (w) => w.ctr7d },
                    { header: "Avg Position (7d)", accessor: (w) => w.avgPosition7d },
                    { header: "Starred", accessor: (w) => (w.starred ? "yes" : "no") },
                  ]);
                  if (!downloaded) {
                    toast({ title: "Nothing to export", description: "No websites match the current filters.", variant: "destructive" });
                  }
                }}
                disabled={sortedWebsites.length === 0}
              >
                <Download className="h-4 w-4 mr-2" />
                Export CSV
              </Button>
              <Button 
                variant={showStarred ? "secondary" : "outline"} 
                size="sm"
                onClick={() => setShowStarred(!showStarred)}
              >
                <Star className={`h-4 w-4 mr-2 ${showStarred ? "fill-primary" : ""}`} />
                Starred
              </Button>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input 
                  placeholder="Search domains..." 
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-8 h-9 w-full sm:w-[200px] lg:w-[300px]"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[50px]"></TableHead>
                  <TableHead>Domain</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right"><SortHeader label="Health" sortKey="gscHealth" /></TableHead>
                  <TableHead className="text-right">Uptime</TableHead>
                  <TableHead className="text-right"><SortHeader label="Clicks (7d)" sortKey="clicks7d" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Impressions" sortKey="impressions7d" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Pos" sortKey="avgPosition7d" /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingWebsites ? (
                  <TableRow><TableCell colSpan={8} className="text-center py-8"><Skeleton className="h-8 w-full sm:w-[200px] mx-auto" /></TableCell></TableRow>
                ) : websites.length === 0 ? (
                  <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No websites found.</TableCell></TableRow>
                ) : (
                  sortedWebsites.map((site) => (
                    <TableRow key={site.id}>
                      <TableCell>
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="h-8 w-8"
                          onClick={() => handleToggleStar(site.id)}
                        >
                          <Star className={`h-4 w-4 ${site.starred ? "fill-primary text-primary" : "text-muted-foreground"}`} />
                        </Button>
                      </TableCell>
                      <TableCell className="font-medium">
                        <Link href={websitePath(site.id, site.domain)} className="hover:underline">
                          {site.domain}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={site.dataStatus === 'synced' ? 'default' : 'secondary'}>
                          {site.dataStatus}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right"><HealthCell site={site} /></TableCell>
                      <TableCell className="text-right">
                        {uptimeByWebsite.has(site.id) ? (
                          <span className={
                            (uptimeByWebsite.get(site.id) ?? 100) >= 99.5
                              ? "text-emerald-500"
                              : (uptimeByWebsite.get(site.id) ?? 100) >= 98
                                ? "text-amber-500"
                                : "text-destructive"
                          }>
                            {(uptimeByWebsite.get(site.id) ?? 0).toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="font-medium">{site.clicks7d?.toLocaleString() ?? 0}</div>
                        <div className={`text-xs ${site.clicksChange > 0 ? "text-emerald-500" : site.clicksChange < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                          {site.clicksChange > 0 ? "+" : ""}{site.clicksChange}%
                        </div>
                      </TableCell>
                      <TableCell className="text-right">{site.impressions7d?.toLocaleString() ?? 0}</TableCell>
                      <TableCell className="text-right">{site.avgPosition7d?.toFixed(1) ?? "-"}</TableCell>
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
