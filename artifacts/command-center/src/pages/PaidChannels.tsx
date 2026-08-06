import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  useGetPaidPerformance,
  getGetPaidPerformanceQueryKey,
  useRunPaidIngestion,
  useGetMe,
  type AdCampaignSummary,
  type AdAccountSummary,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { useQueryClient } from "@tanstack/react-query";
import { Megaphone, RefreshCw, Download, ExternalLink, Phone } from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { format, parseISO } from "date-fns";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";
import { websitePath } from "@/lib/websiteSlug";

type Period = "7d" | "30d" | "90d" | "all";

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function platformLabel(platform: string): string {
  if (platform === "google_ads") return "Google Ads";
  if (platform === "microsoft_ads") return "Microsoft Ads";
  return platform;
}

export default function PaidChannels() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const [period, setPeriod] = useState<Period>("30d");
  const { data, isLoading } = useGetPaidPerformance({ period });
  const runIngestion = useRunPaidIngestion();

  const handleRun = () => {
    runIngestion.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetPaidPerformanceQueryKey({ period }) });
      },
    });
  };

  const trend = useMemo(
    () => (data?.trend ?? []).map((t) => ({ ...t, label: t.date })),
    [data?.trend],
  );

  const {
    sorted: sortedAccounts,
    sortKey: accountSortKey,
    sortDir: accountSortDir,
    toggleSort: toggleAccountSort,
  } = useSortableTable(
    data?.byAccount ?? [],
    {
      accountName: (a) => a.accountName,
      platform: (a) => platformLabel(a.platform),
      campaigns: (a) => a.campaigns,
      cost: (a) => a.cost,
      conversions: (a) => a.conversions,
      roas: (a) => a.roas,
    },
    { initialKey: "cost", initialDir: "desc" },
  );

  const {
    sorted: sortedCampaigns,
    sortKey: campaignSortKey,
    sortDir: campaignSortDir,
    toggleSort: toggleCampaignSort,
  } = useSortableTable(
    data?.topCampaigns ?? [],
    {
      name: (c) => c.name,
      website: (c) => c.domain ?? "",
      status: (c) => c.status,
      cost: (c) => c.cost,
      conversions: (c) => c.conversions,
      roas: (c) => c.roas,
    },
    { initialKey: "cost", initialDir: "desc" },
  );

  const handleExport = () => {
    const downloaded = exportToCsv("paid-campaigns", data?.topCampaigns ?? [], [
      { header: "Campaign", accessor: (r: AdCampaignSummary) => r.name },
      { header: "Platform", accessor: (r: AdCampaignSummary) => platformLabel(r.platform) },
      { header: "Account", accessor: (r: AdCampaignSummary) => r.accountName },
      { header: "Website", accessor: (r: AdCampaignSummary) => r.domain ?? "" },
      { header: "Status", accessor: (r: AdCampaignSummary) => r.status },
      { header: "Spend", accessor: (r: AdCampaignSummary) => r.cost },
      { header: "Clicks", accessor: (r: AdCampaignSummary) => r.clicks },
      { header: "Conversions", accessor: (r: AdCampaignSummary) => r.conversions },
      { header: "ROAS", accessor: (r: AdCampaignSummary) => r.roas },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No campaigns to export.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Megaphone className="h-7 w-7" /> Paid Channels
          </h1>
          <p className="text-muted-foreground mt-2">
            Ad spend, ROAS, and call conversions across Google Ads &amp; Microsoft Advertising for the
            tracked cohort.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
            <SelectTrigger className="w-[120px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">Last 7d</SelectItem>
              <SelectItem value="30d">Last 30d</SelectItem>
              <SelectItem value="90d">Last 90d</SelectItem>
              <SelectItem value="all">All time</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={handleExport} disabled={!data?.topCampaigns?.length}>
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </Button>
          {isAdmin && (
            <Button onClick={handleRun} disabled={runIngestion.isPending}>
              <RefreshCw className={`h-4 w-4 mr-2 ${runIngestion.isPending ? "animate-spin" : ""}`} />
              Run Ingestion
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
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Total Spend</div>
              <div className="text-2xl font-bold">{money(data?.totals.cost ?? 0)}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Conversions</div>
              <div className="text-2xl font-bold">{(data?.totals.conversions ?? 0).toLocaleString()}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">ROAS</div>
              <div className="text-2xl font-bold">{(data?.totals.roas ?? 0).toFixed(2)}×</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Phone className="h-3 w-3" /> Calls
              </div>
              <div className="text-2xl font-bold">{(data?.totals.calls ?? 0).toLocaleString()}</div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Spend &amp; Conversions Trend</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[280px] w-full" />
          ) : trend.length ? (
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickFormatter={(v: string) => format(parseISO(v), "MMM d")}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    minTickGap={24}
                  />
                  <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                    labelFormatter={(v: string) => format(parseISO(v), "MMM d, yyyy")}
                    formatter={(val: number, name: string) =>
                      name === "cost" ? [money(val), "Spend"] : [val.toLocaleString(), "Conversions"]
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="cost"
                    stroke="hsl(184 100% 40%)"
                    fill="hsl(184 100% 40% / 0.15)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No paid spend recorded yet.</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Accounts</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[200px] w-full" />
          ) : data?.byAccount?.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader
                    label="Account"
                    sortKey="accountName"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Platform"
                    sortKey="platform"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Campaigns"
                    sortKey="campaigns"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Spend"
                    sortKey="cost"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Conv."
                    sortKey="conversions"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="right"
                  />
                  <SortableHeader
                    label="ROAS"
                    sortKey="roas"
                    activeKey={accountSortKey}
                    dir={accountSortDir}
                    onSort={toggleAccountSort}
                    align="right"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedAccounts.map((a: AdAccountSummary) => (
                  <TableRow key={a.accountId}>
                    <TableCell className="font-medium">{a.accountName}</TableCell>
                    <TableCell>{platformLabel(a.platform)}</TableCell>
                    <TableCell className="text-right">{a.campaigns}</TableCell>
                    <TableCell className="text-right">{money(a.cost)}</TableCell>
                    <TableCell className="text-right">{a.conversions}</TableCell>
                    <TableCell className="text-right">{a.roas.toFixed(2)}×</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No ad accounts connected.</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Top Campaigns</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[300px] w-full" />
          ) : data?.topCampaigns?.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader
                    label="Campaign"
                    sortKey="name"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Website"
                    sortKey="website"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Status"
                    sortKey="status"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Spend"
                    sortKey="cost"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Conv."
                    sortKey="conversions"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                  <SortableHeader
                    label="ROAS"
                    sortKey="roas"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedCampaigns.map((c: AdCampaignSummary) => (
                  <TableRow key={c.campaignId}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>
                      {c.websiteId != null ? (
                        <Link
                          href={websitePath(c.websiteId, c.domain)}
                          className="text-primary hover:underline inline-flex items-center gap-1"
                        >
                          {c.domain} <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`text-xs ${
                          c.status === "enabled"
                            ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                            : "bg-muted text-muted-foreground border-border"
                        }`}
                      >
                        {c.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">{money(c.cost)}</TableCell>
                    <TableCell className="text-right">{c.conversions}</TableCell>
                    <TableCell className="text-right">{c.roas.toFixed(2)}×</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No campaigns yet.</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
