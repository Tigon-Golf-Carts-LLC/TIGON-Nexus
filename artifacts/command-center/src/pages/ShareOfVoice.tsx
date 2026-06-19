import { useState } from "react";
import { useParams, Link } from "wouter";
import {
  useGetWebsite,
  getGetWebsiteQueryKey,
  useGetSerpConfig,
  getGetSerpConfigQueryKey,
  useUpdateSerpConfig,
  useRunSerpTrackingForSite,
  useListPriorityKeywords,
  getListPriorityKeywordsQueryKey,
  useAddPriorityKeyword,
  useDeletePriorityKeyword,
  useListCompetitors,
  getListCompetitorsQueryKey,
  useAddCompetitor,
  useDeleteCompetitor,
  useGetShareOfVoice,
  getGetShareOfVoiceQueryKey,
  useGetCompetitorMovements,
  getGetCompetitorMovementsQueryKey,
  useGetSerpFeatures,
  getGetSerpFeaturesQueryKey,
  useGetMe,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowLeft,
  ArrowDownRight,
  Plus,
  Trash2,
  Target,
  Users,
  TrendingUp,
  Download,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { exportToCsv } from "@/lib/exportCsv";

const CHART_COLORS = [
  "hsl(var(--primary))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-5))",
  "hsl(var(--chart-4))",
];

export default function ShareOfVoice() {
  const params = useParams();
  const id = Number(params.id);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: me } = useGetMe();
  const canEdit = me?.role === "admin" || me?.role === "analyst";

  const [period, setPeriod] = useState<"week" | "month">("week");
  const [newKeyword, setNewKeyword] = useState("");
  const [promoteValue, setPromoteValue] = useState("");
  const [newCompetitorDomain, setNewCompetitorDomain] = useState("");
  const [newCompetitorLabel, setNewCompetitorLabel] = useState("");
  const [confirmScanOpen, setConfirmScanOpen] = useState(false);
  const [pendingSchedule, setPendingSchedule] = useState<
    "daily" | "weekly" | "monthly" | null
  >(null);

  const { data: detail } = useGetWebsite(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteQueryKey(id) },
  });

  const { data: config, isLoading: isLoadingConfig } = useGetSerpConfig(id, {
    query: { enabled: !!id, queryKey: getGetSerpConfigQueryKey(id) },
  });

  const { data: keywords } = useListPriorityKeywords(id, {
    query: { enabled: !!id, queryKey: getListPriorityKeywordsQueryKey(id) },
  });

  const { data: competitors } = useListCompetitors(id, {
    query: { enabled: !!id, queryKey: getListCompetitorsQueryKey(id) },
  });

  const { data: sov, isLoading: isLoadingSov } = useGetShareOfVoice(id, {
    query: { enabled: !!id, queryKey: getGetShareOfVoiceQueryKey(id) },
  });

  const { data: movements } = useGetCompetitorMovements(id, period, {
    query: { enabled: !!id, queryKey: getGetCompetitorMovementsQueryKey(id, period) },
  });

  const { data: features } = useGetSerpFeatures(id, {
    query: { enabled: !!id, queryKey: getGetSerpFeaturesQueryKey(id) },
  });

  const updateConfig = useUpdateSerpConfig();
  const runScan = useRunSerpTrackingForSite();
  const addKeyword = useAddPriorityKeyword();
  const deleteKeyword = useDeletePriorityKeyword();
  const addCompetitor = useAddCompetitor();
  const deleteCompetitor = useDeleteCompetitor();

  const invalidateConfig = () =>
    queryClient.invalidateQueries({ queryKey: getGetSerpConfigQueryKey(id) });
  const invalidateAnalytics = () => {
    queryClient.invalidateQueries({ queryKey: getGetShareOfVoiceQueryKey(id) });
    queryClient.invalidateQueries({ queryKey: getGetCompetitorMovementsQueryKey(id, period) });
    queryClient.invalidateQueries({ queryKey: getGetSerpFeaturesQueryKey(id) });
  };
  const invalidateKeywords = () => {
    queryClient.invalidateQueries({ queryKey: getListPriorityKeywordsQueryKey(id) });
    invalidateConfig();
    invalidateAnalytics();
  };
  const invalidateCompetitors = () => {
    queryClient.invalidateQueries({ queryKey: getListCompetitorsQueryKey(id) });
    invalidateConfig();
    invalidateAnalytics();
  };

  if (isLoadingConfig) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-[300px]" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  const website = detail?.website;
  const trackedQueries = (detail?.topQueries ?? []).map((q) => q.query);
  const existingKeywords = new Set((keywords ?? []).map((k) => k.keyword.toLowerCase()));
  const promoteOptions = trackedQueries.filter((q) => !existingKeywords.has(q.toLowerCase()));

  const handleConfigChange = (patch: {
    frequency?: "daily" | "weekly" | "monthly";
    enabled?: boolean;
  }) => {
    updateConfig.mutate(
      { websiteId: id, data: patch },
      {
        onSuccess: () => {
          invalidateConfig();
          toast({ title: "Tracking settings updated" });
        },
        onError: (err) =>
          toast({ title: "Update failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  // "Off" in the schedule dropdown means scheduling is disabled (manual-only).
  // Picking a cadence re-enables scheduling with that cadence.
  const scheduleValue = config?.enabled ? (config.frequency ?? "weekly") : "off";
  // Turning a schedule OFF costs nothing — apply immediately. Turning it ON (or
  // switching cadence) incurs recurring spend, so confirm the estimate first.
  const handleScheduleChange = (value: string) => {
    if (value === "off") {
      handleConfigChange({ enabled: false });
    } else {
      setPendingSchedule(value as "daily" | "weekly" | "monthly");
    }
  };

  const keywordCount = config?.keywordCount ?? 0;
  const costPerQuery = config?.costPerQueryUsd ?? 0.002;
  const RUNS_PER_MONTH = { daily: 30, weekly: 52 / 12, monthly: 1 } as const;
  const scanCostEstimate = keywordCount * costPerQuery;
  const scheduleMonthlyEstimate = pendingSchedule
    ? keywordCount * costPerQuery * RUNS_PER_MONTH[pendingSchedule]
    : 0;

  const confirmSchedule = () => {
    if (!pendingSchedule) return;
    handleConfigChange({ frequency: pendingSchedule, enabled: true });
    setPendingSchedule(null);
  };

  const handleScanNow = () => {
    if (keywordCount === 0) {
      toast({
        title: "No keywords to scan",
        description: "Add at least one priority keyword first.",
        variant: "destructive",
      });
      return;
    }
    setConfirmScanOpen(true);
  };

  const confirmScan = () => {
    setConfirmScanOpen(false);
    runScan.mutate(
      { websiteId: id },
      {
        onSuccess: (data) => {
          invalidateConfig();
          invalidateAnalytics();
          toast({ title: "Scan complete", description: data.message });
        },
        onError: (err) =>
          toast({ title: "Scan failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleAddKeyword = (keyword: string, source: "manual" | "promoted") => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    addKeyword.mutate(
      { websiteId: id, data: { keyword: trimmed, source } },
      {
        onSuccess: () => {
          invalidateKeywords();
          setNewKeyword("");
          setPromoteValue("");
          toast({ title: "Keyword added", description: trimmed });
        },
        onError: (err) =>
          toast({ title: "Failed to add keyword", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleDeleteKeyword = (keywordId: number) => {
    deleteKeyword.mutate(
      { websiteId: id, keywordId },
      {
        onSuccess: () => {
          invalidateKeywords();
          toast({ title: "Keyword removed" });
        },
        onError: (err) =>
          toast({ title: "Failed to remove keyword", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleAddCompetitor = () => {
    const domain = newCompetitorDomain.trim();
    if (!domain) return;
    addCompetitor.mutate(
      { websiteId: id, data: { domain, label: newCompetitorLabel.trim() || null } },
      {
        onSuccess: () => {
          invalidateCompetitors();
          setNewCompetitorDomain("");
          setNewCompetitorLabel("");
          toast({ title: "Competitor added", description: domain });
        },
        onError: (err) =>
          toast({ title: "Failed to add competitor", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleDeleteCompetitor = (competitorId: number) => {
    deleteCompetitor.mutate(
      { websiteId: id, competitorId },
      {
        onSuccess: () => {
          invalidateCompetitors();
          toast({ title: "Competitor removed" });
        },
        onError: (err) =>
          toast({ title: "Failed to remove competitor", description: err.message, variant: "destructive" }),
      },
    );
  };

  const sovEntities = sov?.entities ?? [];
  const trendDomains = sovEntities.map((e) => e.domain);
  const trendData = (sov?.trend ?? []).map((point) => {
    const row: Record<string, string | number> = { date: point.date };
    for (const entry of point.entries) {
      row[entry.domain] = entry.sov;
    }
    return row;
  });
  const labelFor = (domain: string) => {
    const ent = sovEntities.find((e) => e.domain === domain);
    if (ent?.isUs) return `${domain} (us)`;
    return ent?.label ? `${ent.label}` : domain;
  };

  const handleExportSov = () => {
    exportToCsv(
      `share-of-voice-${website?.domain ?? id}`,
      sovEntities,
      [
        { header: "Domain", accessor: (e) => e.domain },
        { header: "Label", accessor: (e) => e.label ?? "" },
        { header: "Is Us", accessor: (e) => (e.isUs ? "yes" : "no") },
        { header: "Share of Voice %", accessor: (e) => e.sov },
      ],
    );
  };

  const handleExportMovements = () => {
    exportToCsv(
      `competitor-movements-${period}-${website?.domain ?? id}`,
      movements?.movements ?? [],
      [
        { header: "Keyword", accessor: (m) => m.keyword },
        { header: "Our Previous Position", accessor: (m) => m.ourPreviousPosition ?? "" },
        { header: "Our Current Position", accessor: (m) => m.ourCurrentPosition ?? "" },
        { header: "Delta", accessor: (m) => m.delta },
        { header: "Taken By", accessor: (m) => m.takenByLabel ?? m.takenByDomain ?? "" },
      ],
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href={`/websites/${id}`} className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-6 w-6" />
          </Link>
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
              <Target className="h-7 w-7 text-primary" /> Share of Voice
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {website?.displayName || website?.domain || "Website"} — competitor SERP tracking
            </p>
          </div>
        </div>
      </div>

      {/* Tracking Config */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" /> Tracking Configuration
          </CardTitle>
          <CardDescription>
            Tracks your priority keywords against competitors on Google. Costs are estimates.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Schedule</div>
              <Select
                value={scheduleValue}
                onValueChange={handleScheduleChange}
                disabled={!canEdit}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off (manual only)</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {scheduleValue === "off"
                  ? "Scheduled scans are off — use Scan now."
                  : `Auto-scans ${scheduleValue}.`}
              </p>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Scan now</div>
              <Button
                variant="outline"
                className="h-10 w-full"
                onClick={handleScanNow}
                disabled={!canEdit || runScan.isPending}
              >
                <RefreshCw
                  className={`h-4 w-4 mr-2 ${runScan.isPending ? "animate-spin" : ""}`}
                />
                {runScan.isPending ? "Scanning…" : "Scan now"}
              </Button>
              <p className="text-xs text-muted-foreground">Run a one-off scan immediately.</p>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Scope</div>
              <div className="text-sm h-10 flex items-center">
                {config?.keywordCount ?? 0} keywords · {config?.competitorCount ?? 0} competitors
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Est. Monthly Cost</div>
              <div className="text-2xl font-bold">
                ${config?.estimatedMonthlyCostUsd?.toFixed(2) ?? "0.00"}
              </div>
              <div className="text-xs text-muted-foreground">
                {config?.estimatedMonthlyQueries?.toLocaleString() ?? 0} queries · $
                {config?.costPerQueryUsd?.toFixed(3) ?? "0.000"}/query
              </div>
            </div>
          </div>
          {config?.lastTrackedAt && (
            <p className="text-xs text-muted-foreground mt-4">
              Last tracked: {format(parseISO(config.lastTrackedAt), "MMM d, yyyy h:mm a")}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Priority Keywords */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5" /> Priority Keywords
            </CardTitle>
            <CardDescription>Keywords tracked for share-of-voice analysis.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {canEdit && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    placeholder="Add a keyword…"
                    value={newKeyword}
                    onChange={(e) => setNewKeyword(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddKeyword(newKeyword, "manual")}
                  />
                  <Button
                    onClick={() => handleAddKeyword(newKeyword, "manual")}
                    disabled={!newKeyword.trim() || addKeyword.isPending}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {promoteOptions.length > 0 && (
                  <div className="flex gap-2">
                    <Select value={promoteValue} onValueChange={setPromoteValue}>
                      <SelectTrigger>
                        <SelectValue placeholder="Promote from top queries…" />
                      </SelectTrigger>
                      <SelectContent>
                        {promoteOptions.slice(0, 30).map((q) => (
                          <SelectItem key={q} value={q}>
                            {q}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="outline"
                      onClick={() => handleAddKeyword(promoteValue, "promoted")}
                      disabled={!promoteValue || addKeyword.isPending}
                    >
                      Promote
                    </Button>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              {keywords?.length ? (
                keywords.map((k) => (
                  <div
                    key={k.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-md border bg-muted/20"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium text-sm">{k.keyword}</span>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {k.source}
                      </Badge>
                    </div>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => handleDeleteKeyword(k.id)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground py-4 text-center">No keywords tracked yet.</p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Competitors */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" /> Competitors
            </CardTitle>
            <CardDescription>Named competitor domains tracked against your site.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {canEdit && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder="competitor.com"
                  value={newCompetitorDomain}
                  onChange={(e) => setNewCompetitorDomain(e.target.value)}
                />
                <Input
                  placeholder="Label (optional)"
                  value={newCompetitorLabel}
                  onChange={(e) => setNewCompetitorLabel(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddCompetitor()}
                />
                <Button
                  onClick={handleAddCompetitor}
                  disabled={!newCompetitorDomain.trim() || addCompetitor.isPending}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            )}
            <div className="space-y-2">
              {competitors?.length ? (
                competitors.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-md border bg-muted/20"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium text-sm">{c.domain}</span>
                      {c.label && (
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {c.label}
                        </Badge>
                      )}
                    </div>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => handleDeleteCompetitor(c.id)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground py-4 text-center">No competitors tracked yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Share of Voice */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Share of Voice</CardTitle>
            <CardDescription>
              % of priority keywords ranking in the top 10
              {sov?.latestDate ? ` · latest ${format(parseISO(sov.latestDate), "MMM d, yyyy")}` : ""}
            </CardDescription>
          </div>
          {sovEntities.length > 0 && (
            <Button variant="outline" size="sm" onClick={handleExportSov}>
              <Download className="h-4 w-4 mr-2" /> Export
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          {isLoadingSov ? (
            <Skeleton className="h-[300px] w-full" />
          ) : sovEntities.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No share-of-voice data yet. Add keywords and competitors, then run tracking.
            </p>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {sovEntities.map((e, i) => (
                  <div
                    key={e.domain}
                    className={`p-4 rounded-lg border ${e.isUs ? "border-primary/40 bg-primary/5" : "bg-muted/20"}`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }}
                      />
                      <span className="text-sm font-medium truncate" title={e.domain}>
                        {e.isUs ? "Us" : e.label || e.domain}
                      </span>
                    </div>
                    <div className="text-2xl font-bold">{e.sov.toFixed(1)}%</div>
                    <div className="text-xs text-muted-foreground truncate">{e.domain}</div>
                  </div>
                ))}
              </div>
              {trendData.length > 1 && (
                <div className="h-[300px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData} margin={{ top: 5, right: 30, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(val) => format(parseISO(val), "MMM d")}
                        stroke="hsl(var(--muted-foreground))"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        stroke="hsl(var(--muted-foreground))"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        unit="%"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "hsl(var(--card))",
                          borderColor: "hsl(var(--border))",
                          color: "hsl(var(--foreground))",
                        }}
                        labelFormatter={(val) => format(parseISO(val), "MMM d, yyyy")}
                        formatter={(value: number, name: string) => [`${value.toFixed(1)}%`, labelFor(name)]}
                      />
                      <Legend formatter={(value) => labelFor(value)} />
                      {trendDomains.map((domain, i) => (
                        <Line
                          key={domain}
                          type="monotone"
                          dataKey={domain}
                          stroke={CHART_COLORS[i % CHART_COLORS.length]}
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 5 }}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Position-change attribution */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ArrowDownRight className="h-5 w-5 text-destructive" /> Competitor Movements
            </CardTitle>
            <CardDescription>
              Keywords where a competitor overtook us
              {movements?.fromDate && movements?.toDate
                ? ` · ${format(parseISO(movements.fromDate), "MMM d")} → ${format(parseISO(movements.toDate), "MMM d")}`
                : ""}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as "week" | "month")}>
              <SelectTrigger className="w-[120px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="week">Week</SelectItem>
                <SelectItem value="month">Month</SelectItem>
              </SelectContent>
            </Select>
            {(movements?.movements?.length ?? 0) > 0 && (
              <Button variant="outline" size="sm" onClick={handleExportMovements}>
                <Download className="h-4 w-4 mr-2" /> Export
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {movements?.byCompetitor && movements.byCompetitor.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {movements.byCompetitor.map((c) => (
                <Badge key={c.domain} variant="secondary" className="text-xs">
                  {c.label || c.domain}: {c.keywordsTaken} taken
                </Badge>
              ))}
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Keyword</TableHead>
                <TableHead className="text-right">Our Prev</TableHead>
                <TableHead className="text-right">Our Now</TableHead>
                <TableHead className="text-right">Δ</TableHead>
                <TableHead>Taken By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements?.movements?.length ? (
                movements.movements.map((m, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium max-w-[220px] truncate">{m.keyword}</TableCell>
                    <TableCell className="text-right">{m.ourPreviousPosition ?? "—"}</TableCell>
                    <TableCell className="text-right">{m.ourCurrentPosition ?? "—"}</TableCell>
                    <TableCell className="text-right text-destructive">
                      {m.delta > 0 ? `+${m.delta}` : m.delta}
                    </TableCell>
                    <TableCell className="truncate max-w-[160px]">
                      {m.takenByLabel || m.takenByDomain || "—"}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-4 text-muted-foreground">
                    No competitor takeovers this {period}.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* SERP-feature ownership */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5" /> SERP Feature Ownership
          </CardTitle>
          <CardDescription>
            Who owns SERP features across your priority keywords
            {features?.latestDate ? ` · ${format(parseISO(features.latestDate), "MMM d, yyyy")}` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {features?.rows?.length ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Badge className="text-xs">Us: {features.ownership.us}</Badge>
                <Badge variant="secondary" className="text-xs">Others: {features.ownership.other}</Badge>
                {features.ownership.byCompetitor.map((c) => (
                  <Badge key={c.domain} variant="outline" className="text-xs">
                    {c.domain}: {c.count}
                  </Badge>
                ))}
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Keyword</TableHead>
                      {features.features.map((f) => (
                        <TableHead key={f} className="capitalize">
                          {f.replace(/_/g, " ")}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {features.rows.map((row, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium max-w-[200px] truncate">{row.keyword}</TableCell>
                        {features.features.map((f) => {
                          const owner = row.features[f];
                          const isUs = owner === sov?.domain || owner === website?.domain;
                          return (
                            <TableCell key={f}>
                              {owner ? (
                                <span className={isUs ? "text-primary font-medium" : "text-muted-foreground"}>
                                  {isUs ? "Us" : owner}
                                </span>
                              ) : (
                                <span className="text-muted-foreground/40">—</span>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">No SERP feature data yet.</p>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirmScanOpen} onOpenChange={setConfirmScanOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Run a SERP scan now?</AlertDialogTitle>
            <AlertDialogDescription>
              This will query {keywordCount} keyword{keywordCount === 1 ? "" : "s"} via DataForSEO at
              ${costPerQuery.toFixed(4)}/keyword, costing approximately{" "}
              <span className="font-semibold text-foreground">
                ${scanCostEstimate.toFixed(4)}
              </span>{" "}
              this run. Actual cost is recorded after the scan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmScan}>Run scan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingSchedule !== null}
        onOpenChange={(open) => !open && setPendingSchedule(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enable {pendingSchedule} auto-scans?</AlertDialogTitle>
            <AlertDialogDescription>
              Scanning {keywordCount} keyword{keywordCount === 1 ? "" : "s"} {pendingSchedule} at
              ${costPerQuery.toFixed(4)}/keyword is an estimated{" "}
              <span className="font-semibold text-foreground">
                ${scheduleMonthlyEstimate.toFixed(2)}/month
              </span>{" "}
              in recurring DataForSEO spend. You can turn this off anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSchedule}>
              Enable schedule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
