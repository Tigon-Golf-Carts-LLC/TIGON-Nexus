import { useEffect, useState } from "react";
import { 
  useGetWebsite, 
  getGetWebsiteQueryKey,
  useGetWebsiteMetrics, 
  getGetWebsiteMetricsQueryKey,
  useGetWebsiteBreakdowns,
  getGetWebsiteBreakdownsQueryKey,
  useGetWebsiteSearchSurfaces,
  getGetWebsiteSearchSurfacesQueryKey,
  useGetWebsiteYoutube,
  getGetWebsiteYoutubeQueryKey,
  useGetWebsiteMerchant,
  getGetWebsiteMerchantQueryKey,
  useToggleWebsiteStar,
  useMarkWebsiteSeen,
  getListWebsitesQueryKey,
  useSetTwilioNumber,
  useGetMe,
  useListConnections,
  getListConnectionsQueryKey,
  useListYoutubeChannelsForConnection,
  getListYoutubeChannelsForConnectionQueryKey,
  useListMerchantAccountsForConnection,
  getListMerchantAccountsForConnectionQueryKey,
  useLinkYoutubeChannel,
  useUnlinkYoutubeChannel,
  useLinkMerchantCenter,
  useUnlinkMerchantCenter,
  useUpdateStrategyNotes,
  useDeleteStrategyNotes,
} from "@workspace/api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowUpRight, ArrowDownRight, ExternalLink, Star, ShieldAlert, Zap, Search, Youtube, ShoppingBag, CheckCircle2, XCircle, Clock, Target, Plus, PhoneCall, Pencil, Trash2, Loader2, ShoppingCart, NotebookPen, Save, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { CallAnalyticsCard } from "@/components/CallAnalyticsCard";
import { BuyNumberDialog } from "@/components/BuyNumberDialog";
import { Link } from "wouter";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { useListAnnotations, getListAnnotationsQueryKey } from "@workspace/api-client-react";
import { AnnotationsTimeline } from "@/components/AnnotationsTimeline";
import { annotationMarkers } from "@/lib/annotationMarkers";
import { useWebsiteRouteId, websitePath } from "@/lib/websiteSlug";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { AiInsights } from "@/components/AiInsights";
import { SearchSurfacesPanel } from "@/components/SearchSurfacesPanel";
import { TechnicalHealthPanel } from "@/components/TechnicalHealthPanel";
import { PaidPerformancePanel } from "@/components/PaidPerformancePanel";
import { CallConversionsCard } from "@/components/CallConversionsCard";

// Show a compact path (no protocol/host) for the page a query ranks on, while
// the full URL stays available via the link's title/href.
function formatRankingUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const path = `${u.pathname}${u.search}`.replace(/\/$/, "");
    return path === "" ? u.hostname : path;
  } catch {
    return raw;
  }
}

export default function WebsiteDetail() {
  const { id, notFound: assetNotFound } = useWebsiteRouteId();
  const queryClient = useQueryClient();

  const [period, setPeriod] = useState<7 | 28>(7);
  const [showYoy, setShowYoy] = useState(false);

  const { data: detail, isLoading: isLoadingWebsite, isError: isWebsiteError } = useGetWebsite(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteQueryKey(id) }
  });

  // Opening an asset counts as seeing it: swap the "New — Unreviewed" tag for
  // "Seen" the first time the detail page loads with that tag present.
  const markSeen = useMarkWebsiteSeen();
  const detailTags = detail?.website?.tags;
  useEffect(() => {
    if (!id || !detailTags?.includes("New — Unreviewed") || markSeen.isPending) return;
    markSeen.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListWebsitesQueryKey() });
        },
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, detailTags]);

  const { data: metrics, isLoading: isLoadingMetrics } = useGetWebsiteMetrics(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteMetricsQueryKey(id) }
  });

  const dailySeries = (metrics?.daily ?? []).slice(-period);
  const yoyAvailable = metrics?.yoyAvailable ?? false;
  const yoySeries = (metrics?.yoy ?? []).slice(-period);
  // yoy is computed parallel to metrics.daily, so align prior-year values to the
  // current-period x-axis by index after slicing both to the same window.
  const chartSeries = dailySeries.map((d, i) => ({
    ...d,
    yoyClicks: yoySeries[i]?.clicks ?? null,
    yoyImpressions: yoySeries[i]?.impressions ?? null,
  }));

  const annotationParams = { websiteId: id, period: "all" as const };
  const { data: annotations } = useListAnnotations(annotationParams, {
    query: { enabled: !!id, queryKey: getListAnnotationsQueryKey(annotationParams) },
  });
  const visibleDates = dailySeries.map((d) => d.date);

  const { data: breakdowns, isLoading: isLoadingBreakdowns } = useGetWebsiteBreakdowns(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteBreakdownsQueryKey(id) }
  });

  const { data: searchSurfaces } = useGetWebsiteSearchSurfaces(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteSearchSurfacesQueryKey(id) }
  });

  const { data: youtube } = useGetWebsiteYoutube(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteYoutubeQueryKey(id) }
  });

  const { data: merchant } = useGetWebsiteMerchant(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteMerchantQueryKey(id) }
  });

  const toggleStar = useToggleWebsiteStar();

  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const canEditNumber = me?.role === "admin" || me?.role === "analyst";
  const canLink = me?.role === "admin" || me?.role === "analyst";
  const setTwilioNumber = useSetTwilioNumber();
  const [editingNumber, setEditingNumber] = useState(false);
  const [numberInput, setNumberInput] = useState("");
  const [buyOpen, setBuyOpen] = useState(false);

  const { data: connections } = useListConnections({
    query: { queryKey: getListConnectionsQueryKey() }
  });
  const ytConnections = (connections ?? []).filter((c) => c.platform === "youtube" && c.status === "connected");
  const mcConnections = (connections ?? []).filter((c) => c.platform === "merchant_center" && c.status === "connected");

  const [ytSelectedConnectionId, setYtSelectedConnectionId] = useState<number | null>(null);
  const [ytSelectedChannelId, setYtSelectedChannelId] = useState<string>("");
  const [mcSelectedConnectionId, setMcSelectedConnectionId] = useState<number | null>(null);
  const [mcSelectedAccountId, setMcSelectedAccountId] = useState<string>("");

  const { data: ytChannels, isFetching: ytChannelsFetching } = useListYoutubeChannelsForConnection(
    ytSelectedConnectionId ?? 0,
    { query: { enabled: !!ytSelectedConnectionId, queryKey: getListYoutubeChannelsForConnectionQueryKey(ytSelectedConnectionId ?? 0) } }
  );
  const { data: mcAccounts, isFetching: mcAccountsFetching } = useListMerchantAccountsForConnection(
    mcSelectedConnectionId ?? 0,
    { query: { enabled: !!mcSelectedConnectionId, queryKey: getListMerchantAccountsForConnectionQueryKey(mcSelectedConnectionId ?? 0) } }
  );

  const linkYoutube = useLinkYoutubeChannel();
  const unlinkYoutube = useUnlinkYoutubeChannel();
  const linkMerchant = useLinkMerchantCenter();
  const unlinkMerchant = useUnlinkMerchantCenter();

  const handleLinkYoutube = () => {
    if (!ytSelectedChannelId) return;
    linkYoutube.mutate(
      { websiteId: id, data: { channelId: ytSelectedChannelId } },
      {
        onSuccess: () => {
          toast({ title: "YouTube channel linked" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteYoutubeQueryKey(id) });
          setYtSelectedConnectionId(null);
          setYtSelectedChannelId("");
        },
        onError: () => toast({ title: "Failed to link channel", variant: "destructive" }),
      }
    );
  };

  const handleUnlinkYoutube = () => {
    unlinkYoutube.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          toast({ title: "YouTube channel unlinked" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteYoutubeQueryKey(id) });
        },
        onError: () => toast({ title: "Failed to unlink channel", variant: "destructive" }),
      }
    );
  };

  const handleLinkMerchant = () => {
    if (!mcSelectedAccountId) return;
    linkMerchant.mutate(
      { websiteId: id, data: { merchantId: mcSelectedAccountId } },
      {
        onSuccess: () => {
          toast({ title: "Merchant Center account linked" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteMerchantQueryKey(id) });
          setMcSelectedConnectionId(null);
          setMcSelectedAccountId("");
        },
        onError: () => toast({ title: "Failed to link account", variant: "destructive" }),
      }
    );
  };

  const handleUnlinkMerchant = () => {
    unlinkMerchant.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          toast({ title: "Merchant Center account unlinked" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteMerchantQueryKey(id) });
        },
        onError: () => toast({ title: "Failed to unlink account", variant: "destructive" }),
      }
    );
  };

  const [editingNotes, setEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState("");
  const [draftInstructions, setDraftInstructions] = useState("");
  const [confirmDeleteNotes, setConfirmDeleteNotes] = useState(false);
  const updateNotes = useUpdateStrategyNotes();
  const deleteNotes = useDeleteStrategyNotes();

  const startEditNotes = () => {
    setDraftNotes(website?.strategyNotes ?? "");
    setDraftInstructions(website?.instructions ?? "");
    setEditingNotes(true);
  };

  const cancelEditNotes = () => {
    setEditingNotes(false);
    setConfirmDeleteNotes(false);
  };

  const saveNotes = () => {
    updateNotes.mutate(
      { websiteId: id, data: { strategyNotes: draftNotes || null, instructions: draftInstructions || null } },
      {
        onSuccess: () => {
          toast({ title: "Strategy notes saved" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(id) });
          setEditingNotes(false);
        },
        onError: () => toast({ title: "Failed to save notes", variant: "destructive" }),
      }
    );
  };

  const clearNotes = () => {
    deleteNotes.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          toast({ title: "Strategy notes cleared" });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(id) });
          setEditingNotes(false);
          setConfirmDeleteNotes(false);
        },
        onError: () => toast({ title: "Failed to clear notes", variant: "destructive" }),
      }
    );
  };

  const topQueriesRows = detail?.topQueries ?? [];
  const {
    sorted: sortedTopQueries,
    sortKey: topQueriesSortKey,
    sortDir: topQueriesSortDir,
    toggleSort: topQueriesToggleSort,
  } = useSortableTable(
    topQueriesRows,
    {
      query: (q) => q.query,
      clicks: (q) => q.clicks,
      impressions: (q) => q.impressions,
      ctr: (q) => q.ctr,
      position: (q) => q.position,
      trend: (q) => q.trend ?? null,
    },
    { initialKey: "clicks", initialDir: "desc" },
  );

  if (assetNotFound) {
    return <div className="text-center py-12 text-muted-foreground">Website not found</div>;
  }

  if (isLoadingWebsite || (!isWebsiteError && !detail)) {
    return <div className="space-y-6"><Skeleton className="h-10 w-full sm:w-[300px]" /><Skeleton className="h-[400px] w-full" /></div>;
  }

  if (!detail || !detail.website) {
    return <div className="text-center py-12 text-muted-foreground">Website not found</div>;
  }

  const { website, topPages, opportunityFlags } = detail;

  const handleToggleStar = () => {
    toggleStar.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(id) });
        }
      }
    );
  };

  const E164 = /^\+[1-9]\d{1,14}$/;
  const saveNumber = (value: string | null) => {
    if (value !== null && !E164.test(value)) {
      toast({
        title: "Invalid number",
        description: "Use E.164 format, e.g. +15551234567.",
        variant: "destructive",
      });
      return;
    }
    setTwilioNumber.mutate(
      { websiteId: id, data: { phoneNumber: value } },
      {
        onSuccess: () => {
          toast({
            title: value ? "Number saved" : "Number cleared",
            description: value
              ? `${value} is now tracked for this asset.`
              : "Call tracking removed from this asset.",
          });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(id) });
          setEditingNumber(false);
        },
        onError: (err: unknown) => {
          toast({
            title: "Could not save number",
            description: err instanceof Error ? err.message : "Try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-6 w-6" />
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">{website.displayName || website.domain}</h1>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleToggleStar}>
                <Star className={`h-5 w-5 ${website.starred ? 'fill-primary text-primary' : 'text-muted-foreground'}`} />
              </Button>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <Badge variant={website.dataStatus === 'synced' ? 'default' : 'secondary'}>{website.dataStatus}</Badge>
              <span className="text-sm font-medium">Health: {website.healthScore}</span>
              <span className="text-sm text-muted-foreground">
                Last synced: {website.lastSynced ? format(parseISO(website.lastSynced), "MMM d, h:mm a") : 'Never'}
              </span>
              {website.tags?.map(tag => <Badge key={tag} variant="outline" className="text-xs">{tag}</Badge>)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <Link href={`/geo?websiteId=${id}`}>
            <Button variant="outline" size="sm">
              <Target className="h-4 w-4 mr-2" /> GEO Audit
            </Button>
          </Link>
          <Link href={websitePath(id, website.domain, "competitors")}>
            <Button variant="outline" size="sm">
              <Target className="h-4 w-4 mr-2" /> Share of Voice
            </Button>
          </Link>
          <a href={`https://${website.domain}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-primary hover:underline text-sm font-medium">
            Visit Site <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      </div>

      {/* KPI Cards */}
      <AiInsights scope="site" websiteId={id} />
      
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Clicks (7d)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{website.clicks7d?.toLocaleString() ?? 0}</div>
            <p className={`text-xs ${website.clicksChange > 0 ? "text-emerald-500" : website.clicksChange < 0 ? "text-destructive" : "text-muted-foreground"}`}>
              {website.clicksChange > 0 ? "+" : ""}{website.clicksChange}%
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Impressions (7d)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{website.impressions7d?.toLocaleString() ?? 0}</div>
            <p className={`text-xs ${website.impressionsChange > 0 ? "text-emerald-500" : website.impressionsChange < 0 ? "text-destructive" : "text-muted-foreground"}`}>
              {website.impressionsChange > 0 ? "+" : ""}{website.impressionsChange}%
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg CTR</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{website.ctr7d?.toFixed(2)}%</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg Position</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{website.avgPosition7d?.toFixed(1)}</div>
          </CardContent>
        </Card>
      </div>

      {/* Strategy Notes */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <NotebookPen className="h-4 w-4" /> Strategy Notes & Instructions
          </CardTitle>
          {!editingNotes && (
            <Button variant="outline" size="sm" onClick={startEditNotes}>
              <Pencil className="h-3.5 w-3.5 mr-1" />
              {website.strategyNotes || website.instructions ? "Edit" : "Add notes"}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {editingNotes ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">Strategy Notes</label>
                <Textarea
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="High-level strategy for this asset — goals, positioning, key initiatives…"
                  className="min-h-[100px] resize-y text-sm"
                  maxLength={20000}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">Instructions</label>
                <Textarea
                  value={draftInstructions}
                  onChange={(e) => setDraftInstructions(e.target.value)}
                  placeholder="Specific team instructions — tone, content rules, things to avoid…"
                  className="min-h-[100px] resize-y text-sm"
                  maxLength={20000}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2">
                <div>
                  {(website.strategyNotes || website.instructions) && !confirmDeleteNotes && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => setConfirmDeleteNotes(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear all
                    </Button>
                  )}
                  {confirmDeleteNotes && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-destructive">Clear all notes?</span>
                      <Button size="sm" variant="destructive" onClick={clearNotes} disabled={deleteNotes.isPending}>
                        {deleteNotes.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />} Yes, clear
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteNotes(false)}>Cancel</Button>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={cancelEditNotes}>
                    <X className="h-3.5 w-3.5 mr-1" /> Cancel
                  </Button>
                  <Button size="sm" onClick={saveNotes} disabled={updateNotes.isPending}>
                    {updateNotes.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                    <Save className="h-3.5 w-3.5 mr-1" /> Save
                  </Button>
                </div>
              </div>
            </div>
          ) : website.strategyNotes || website.instructions ? (
            <div className="space-y-4">
              {website.strategyNotes && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Strategy Notes</div>
                  <p className="text-sm whitespace-pre-wrap leading-relaxed">{website.strategyNotes}</p>
                </div>
              )}
              {website.instructions && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Instructions</div>
                  <p className="text-sm whitespace-pre-wrap leading-relaxed">{website.instructions}</p>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-1">
              No strategy notes yet. Add notes to guide the team's work on this asset.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Main Content Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column - Trends & Queries (Spans 2) */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Performance Trends</CardTitle>
              <div className="flex gap-2">
                {yoyAvailable && (
                  <Button
                    variant={showYoy ? "default" : "outline"}
                    size="sm"
                    onClick={() => setShowYoy((v) => !v)}
                  >
                    YoY
                  </Button>
                )}
                {[7, 28].map(p => (
                  <Button 
                    key={p} 
                    variant={period === p ? "default" : "outline"} 
                    size="sm" 
                    onClick={() => setPeriod(p as 7|28)}
                  >
                    {p}d
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[350px] w-full">
                {isLoadingMetrics ? (
                  <Skeleton className="h-full w-full" />
                ) : dailySeries.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartSeries} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                      <XAxis 
                        dataKey="date" 
                        tickFormatter={(val) => format(parseISO(val), "MMM d")}
                        stroke="hsl(var(--muted-foreground))"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis yAxisId="left" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis yAxisId="right" orientation="right" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <Tooltip 
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
                        labelFormatter={(val) => format(parseISO(val), "MMM d, yyyy")}
                      />
                      <Legend />
                      <Line yAxisId="left" type="monotone" dataKey="clicks" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} activeDot={{ r: 6 }} name="Clicks" />
                      <Line yAxisId="right" type="monotone" dataKey="impressions" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={false} activeDot={{ r: 6 }} name="Impressions" />
                      {showYoy && yoyAvailable && (
                        <>
                          <Line yAxisId="left" type="monotone" dataKey="yoyClicks" stroke="hsl(var(--primary))" strokeWidth={1.5} strokeDasharray="4 4" dot={false} connectNulls name="Clicks (prior yr)" />
                          <Line yAxisId="right" type="monotone" dataKey="yoyImpressions" stroke="hsl(var(--chart-2))" strokeWidth={1.5} strokeDasharray="4 4" dot={false} connectNulls name="Impressions (prior yr)" />
                        </>
                      )}
                      {annotationMarkers(annotations, visibleDates)}
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-muted-foreground">No metrics available for this period.</div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Top Queries</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableHeader label="Query" sortKey="query" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="left" />
                    <TableHead>Ranking URL</TableHead>
                    <SortableHeader label="Clicks" sortKey="clicks" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="right" />
                    <SortableHeader label="Imp" sortKey="impressions" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="right" />
                    <SortableHeader label="CTR" sortKey="ctr" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="right" />
                    <SortableHeader label="Pos" sortKey="position" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="right" />
                    <SortableHeader label="Trend" sortKey="trend" activeKey={topQueriesSortKey} dir={topQueriesSortDir} onSort={topQueriesToggleSort} align="center" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedTopQueries.length ? (
                    sortedTopQueries.map((q, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium max-w-[200px] truncate">{q.query}</TableCell>
                        <TableCell className="max-w-[260px]">
                          {q.page ? (
                            <a
                              href={q.page}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary hover:underline truncate block"
                              title={q.page}
                            >
                              {formatRankingUrl(q.page)}
                            </a>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{q.clicks.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{q.impressions.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{q.ctr.toFixed(1)}%</TableCell>
                        <TableCell className="text-right">{q.position.toFixed(1)}</TableCell>
                        <TableCell className="text-center">
                          {q.trend === 'rising' && <ArrowUpRight className="h-4 w-4 text-emerald-500 mx-auto" />}
                          {q.trend === 'falling' && <ArrowDownRight className="h-4 w-4 text-destructive mx-auto" />}
                          {q.trend === 'stable' && <span className="text-muted-foreground">-</span>}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow><TableCell colSpan={7} className="text-center py-4 text-muted-foreground">No query data available.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Search Engine Comparison */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Search className="h-5 w-5" /> Search Engine Comparison (7d)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-2 p-4 bg-muted/20 rounded-lg border">
                  <h4 className="font-medium flex items-center gap-2">Google</h4>
                  <div className="text-2xl font-bold">{website.clicks7d?.toLocaleString() || 0}</div>
                  <div className="text-xs text-muted-foreground">{website.impressions7d?.toLocaleString() || 0} impressions</div>
                </div>
                <div className="space-y-2 p-4 bg-muted/20 rounded-lg border">
                  <h4 className="font-medium flex items-center gap-2">Bing</h4>
                  {website.bingClicks7d !== null && website.bingClicks7d !== undefined ? (
                    <>
                      <div className="text-2xl font-bold">{website.bingClicks7d.toLocaleString()}</div>
                      <div className="text-xs text-muted-foreground">{website.bingImpressions7d?.toLocaleString() || 0} impressions</div>
                    </>
                  ) : (
                    <div className="text-sm text-muted-foreground pt-2">Not connected</div>
                  )}
                </div>
                <div className="space-y-2 p-4 bg-muted/20 rounded-lg border">
                  <h4 className="font-medium flex items-center gap-2">Yandex</h4>
                  {website.yandexClicks7d !== null && website.yandexClicks7d !== undefined ? (
                    <>
                      <div className="text-2xl font-bold">{website.yandexClicks7d.toLocaleString()}</div>
                      <div className="text-xs text-muted-foreground">{website.yandexImpressions7d?.toLocaleString() || 0} impressions</div>
                    </>
                  ) : (
                    <div className="text-sm text-muted-foreground pt-2">Not connected</div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Search Surfaces */}
          <SearchSurfacesPanel
            surfaces={searchSurfaces?.surfaces ?? []}
            description="How this site performs across each Google search surface (7d)."
          />

          {/* Technical Health */}
          <TechnicalHealthPanel websiteId={id} />

          {/* Paid Channels */}
          <PaidPerformancePanel websiteId={id} />

          {/* Call Analytics (Twilio) */}
          {website.twilioPhoneNumber && (
            <CallAnalyticsCard websiteId={id} phoneNumber={website.twilioPhoneNumber} />
          )}

          {/* Change Log */}
          <AnnotationsTimeline
            websiteId={id}
            title="Change Log"
            description="Site events and Google algorithm updates correlated with this site's traffic. Markers appear on the trends chart above."
          />
        </div>

        {/* Right Column - Edge, Flags, Breakdowns */}
        <div className="space-y-6">
          {/* YouTube */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Youtube className="h-5 w-5 text-[#FF0000]" /> YouTube
              </CardTitle>
            </CardHeader>
            <CardContent>
              {youtube?.connected ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Subscribers</div>
                      <div className="text-2xl font-bold">{youtube.subscribers?.toLocaleString() ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Views (28d)</div>
                      <div className="text-2xl font-bold">{youtube.views28d?.toLocaleString() ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Watch Hours (28d)</div>
                      <div className="text-lg font-semibold">{youtube.watchHours28d?.toLocaleString() ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Videos</div>
                      <div className="text-lg font-semibold">{youtube.videoCount?.toLocaleString() ?? 0}</div>
                    </div>
                  </div>
                  {youtube.topVideos && youtube.topVideos.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Top Videos</h4>
                      <div className="space-y-2">
                        {youtube.topVideos.slice(0, 5).map((v, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-y-2 text-sm gap-3">
                            <span className="truncate" title={v.title}>{v.title}</span>
                            <span className="font-medium shrink-0">{v.views.toLocaleString()} views</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {canLink && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive w-full"
                      onClick={handleUnlinkYoutube}
                      disabled={unlinkYoutube.isPending}
                    >
                      {unlinkYoutube.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                      Unlink channel
                    </Button>
                  )}
                </div>
              ) : ytConnections.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground text-sm">
                  <Youtube className="h-8 w-8 mx-auto mb-2 opacity-20" />
                  <div>No YouTube account connected</div>
                  <Button asChild size="sm" variant="outline" className="mt-3">
                    <Link href="/connections?platform=youtube">
                      <Plus className="h-3.5 w-3.5 mr-1" /> Connect account
                    </Link>
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 py-2">
                  <p className="text-sm text-muted-foreground">
                    Select a connected account, then pick the channel to link to this asset.
                  </p>
                  <div className="space-y-2">
                    <Select
                      value={ytSelectedConnectionId ? String(ytSelectedConnectionId) : ""}
                      onValueChange={(v) => {
                        setYtSelectedConnectionId(Number(v));
                        setYtSelectedChannelId("");
                      }}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue placeholder="Select Google account…" />
                      </SelectTrigger>
                      <SelectContent>
                        {ytConnections.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {c.accountName || c.accountEmail || `Account ${c.id}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {ytSelectedConnectionId && (
                      <Select
                        value={ytSelectedChannelId}
                        onValueChange={setYtSelectedChannelId}
                        disabled={ytChannelsFetching || !ytChannels}
                      >
                        <SelectTrigger className="h-8 text-sm">
                          <SelectValue placeholder={ytChannelsFetching ? "Loading channels…" : "Select channel…"} />
                        </SelectTrigger>
                        <SelectContent>
                          {(ytChannels ?? []).map((ch) => (
                            <SelectItem key={ch.id} value={ch.id}>
                              {ch.title}{ch.subscriberCount ? ` (${ch.subscriberCount.toLocaleString()} subs)` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={handleLinkYoutube}
                    disabled={!ytSelectedChannelId || linkYoutube.isPending}
                  >
                    {linkYoutube.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                    Link channel
                  </Button>
                  {!canLink && (
                    <p className="text-xs text-muted-foreground text-center">Admin or analyst role required to link.</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Call Conversions */}
          <CallConversionsCard websiteId={id} />

          {/* Twilio Call Tracking number */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PhoneCall className="h-5 w-5 text-primary" /> Call Tracking Number
              </CardTitle>
              <CardDescription>Twilio number for call analytics on this asset.</CardDescription>
            </CardHeader>
            <CardContent>
              {editingNumber ? (
                <div className="space-y-3">
                  <Input
                    value={numberInput}
                    onChange={(e) => setNumberInput(e.target.value)}
                    placeholder="+15551234567"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => saveNumber(numberInput.trim())}
                      disabled={setTwilioNumber.isPending}
                    >
                      {setTwilioNumber.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingNumber(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : website.twilioPhoneNumber ? (
                <div className="space-y-3">
                  <div className="text-lg font-semibold">{website.twilioPhoneNumber}</div>
                  {canEditNumber && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNumberInput(website.twilioPhoneNumber ?? "");
                          setEditingNumber(true);
                        }}
                      >
                        <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={() => saveNumber(null)}
                        disabled={setTwilioNumber.isPending}
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Clear
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 text-center">
                  <div className="text-sm text-muted-foreground">
                    No phone number assigned to this asset.
                  </div>
                  {canEditNumber && (
                    <div className="flex flex-col gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNumberInput("");
                          setEditingNumber(true);
                        }}
                      >
                        <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Number
                      </Button>
                      {isAdmin && (
                        <Button size="sm" variant="ghost" onClick={() => setBuyOpen(true)}>
                          <ShoppingCart className="mr-1.5 h-3.5 w-3.5" /> Buy a Number
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Merchant Center */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-[#4285F4]" /> Merchant Center
              </CardTitle>
            </CardHeader>
            <CardContent>
              {merchant?.connected ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-emerald-500/10">
                      <CheckCircle2 className="h-4 w-4 mx-auto text-emerald-500 mb-1" />
                      <div className="text-lg font-bold">{merchant.productsActive?.toLocaleString() ?? 0}</div>
                      <div className="text-[11px] text-muted-foreground">Active</div>
                    </div>
                    <div className="p-2 rounded-lg bg-destructive/10">
                      <XCircle className="h-4 w-4 mx-auto text-destructive mb-1" />
                      <div className="text-lg font-bold">{merchant.productsDisapproved?.toLocaleString() ?? 0}</div>
                      <div className="text-[11px] text-muted-foreground">Disapproved</div>
                    </div>
                    <div className="p-2 rounded-lg bg-amber-500/10">
                      <Clock className="h-4 w-4 mx-auto text-amber-500 mb-1" />
                      <div className="text-lg font-bold">{merchant.productsPending?.toLocaleString() ?? 0}</div>
                      <div className="text-[11px] text-muted-foreground">Pending</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Shopping Clicks (7d)</div>
                      <div className="text-lg font-semibold">{merchant.shoppingClicks7d?.toLocaleString() ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Shopping Imp (7d)</div>
                      <div className="text-lg font-semibold">{merchant.shoppingImpressions7d?.toLocaleString() ?? 0}</div>
                    </div>
                  </div>
                  {merchant.products && merchant.products.some(p => p.status === 'disapproved') && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Needs Attention</h4>
                      <div className="space-y-2">
                        {merchant.products.filter(p => p.status === 'disapproved').slice(0, 4).map((p, i) => (
                          <div key={i} className="flex items-start gap-2 text-sm">
                            <XCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="truncate font-medium" title={p.title}>{p.title}</div>
                              {p.issue && <div className="text-xs text-muted-foreground">{p.issue}</div>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : mcConnections.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground text-sm">
                  <ShoppingBag className="h-8 w-8 mx-auto mb-2 opacity-20" />
                  <div>No Merchant Center account connected</div>
                  <Button asChild size="sm" variant="outline" className="mt-3">
                    <Link href="/connections?platform=merchant_center">
                      <Plus className="h-3.5 w-3.5 mr-1" /> Connect account
                    </Link>
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 py-2">
                  <p className="text-sm text-muted-foreground">
                    Select a connected account, then pick the Merchant Center ID to link to this asset.
                  </p>
                  <div className="space-y-2">
                    <Select
                      value={mcSelectedConnectionId ? String(mcSelectedConnectionId) : ""}
                      onValueChange={(v) => {
                        setMcSelectedConnectionId(Number(v));
                        setMcSelectedAccountId("");
                      }}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue placeholder="Select Google account…" />
                      </SelectTrigger>
                      <SelectContent>
                        {mcConnections.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {c.accountName || c.accountEmail || `Account ${c.id}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {mcSelectedConnectionId && (
                      <Select
                        value={mcSelectedAccountId}
                        onValueChange={setMcSelectedAccountId}
                        disabled={mcAccountsFetching || !mcAccounts}
                      >
                        <SelectTrigger className="h-8 text-sm">
                          <SelectValue placeholder={mcAccountsFetching ? "Loading accounts…" : "Select Merchant Center ID…"} />
                        </SelectTrigger>
                        <SelectContent>
                          {(mcAccounts ?? []).map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.id}{a.name ? ` — ${a.name}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={handleLinkMerchant}
                    disabled={!mcSelectedAccountId || linkMerchant.isPending}
                  >
                    {linkMerchant.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                    Link account
                  </Button>
                  {!canLink && (
                    <p className="text-xs text-muted-foreground text-center">Admin or analyst role required to link.</p>
                  )}
                </div>
              )}
              {merchant?.connected && canLink && (
                <div className="pt-2 border-t mt-4">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive w-full"
                    onClick={handleUnlinkMerchant}
                    disabled={unlinkMerchant.isPending}
                  >
                    {unlinkMerchant.isPending && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                    Unlink account
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Edge / Security */}
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-primary flex items-center gap-2">
                <ShieldAlert className="h-5 w-5" /> Edge & Security
              </CardTitle>
            </CardHeader>
            <CardContent>
              {website.cfRequests7d !== null && website.cfRequests7d !== undefined ? (
                <div className="space-y-4">
                  <div>
                    <div className="text-sm text-muted-foreground mb-1">Total Requests (7d)</div>
                    <div className="text-2xl font-bold">{website.cfRequests7d.toLocaleString()}</div>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Threats Blocked</div>
                      <div className="text-lg font-semibold text-emerald-500">{website.cfThreatsBlocked7d?.toLocaleString() || 0}</div>
                    </div>
                    <div>
                      <div className="text-sm text-muted-foreground mb-1">Cache Hit Rate</div>
                      <div className="text-lg font-semibold">{website.cfCachePercent?.toFixed(1) || 0}%</div>
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-muted-foreground">Bot Traffic</span>
                      <span className="font-medium">{website.cfBotPercent?.toFixed(1) || 0}%</span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div className="h-full bg-destructive" style={{ width: `${website.cfBotPercent || 0}%` }} />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center py-6 text-muted-foreground text-sm">
                  <Zap className="h-8 w-8 mx-auto mb-2 opacity-20" />
                  <div>Cloudflare not connected</div>
                  <Button asChild size="sm" variant="outline" className="mt-3">
                    <Link href="/connections?platform=cloudflare">
                      <Plus className="h-3.5 w-3.5 mr-1" /> Connect
                    </Link>
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Opportunity Flags */}
          {opportunityFlags && opportunityFlags.length > 0 && (
            <Card className="border-destructive/20 bg-destructive/5">
              <CardHeader>
                <CardTitle className="text-destructive">Opportunities</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {opportunityFlags.map((flag, idx) => (
                  <div key={idx} className="flex gap-3 items-start">
                    <div className="mt-0.5 shrink-0">
                      <ArrowUpRight className="h-4 w-4 text-destructive" />
                    </div>
                    <div>
                      <div className="font-medium text-sm">{flag.label}</div>
                      <div className="text-xs text-muted-foreground">{flag.description}</div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Audience Breakdowns */}
          <Card>
            <CardHeader>
              <CardTitle>Audience Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              {isLoadingBreakdowns ? (
                <Skeleton className="h-[200px] w-full" />
              ) : breakdowns && (breakdowns.trafficSources.length || breakdowns.topPages.length || breakdowns.countries.length || breakdowns.devices.length) ? (
                <div className="space-y-6">
                  {breakdowns.trafficSources.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Traffic Sources</h4>
                      <div className="space-y-2">
                        {breakdowns.trafficSources.slice(0, 5).map((s, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-y-2 text-sm">
                            <span className="capitalize">{s.label}</span>
                            <span className="font-medium">{s.percentage?.toFixed(1)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {breakdowns.topPages.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Top Pages</h4>
                      <div className="space-y-2">
                        {breakdowns.topPages.slice(0, 5).map((p, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-y-2 text-sm gap-3">
                            <span className="truncate" title={p.label}>{p.label}</span>
                            <span className="font-medium shrink-0">{(p.clicks ?? p.sessions ?? 0).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {breakdowns.countries.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Top Countries</h4>
                      <div className="space-y-2">
                        {breakdowns.countries.slice(0, 5).map((c, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-y-2 text-sm">
                            <span>{c.label}</span>
                            <span className="font-medium">{c.percentage?.toFixed(1)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {breakdowns.devices.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">Devices</h4>
                      <div className="space-y-2">
                        {breakdowns.devices.slice(0, 3).map((d, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-y-2 text-sm">
                            <span className="capitalize">{d.label}</span>
                            <span className="font-medium">{d.percentage?.toFixed(1)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-sm text-muted-foreground text-center py-4">No breakdown data</div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {isAdmin && (
        <BuyNumberDialog websiteId={id} open={buyOpen} onOpenChange={setBuyOpen} />
      )}
    </div>
  );
}