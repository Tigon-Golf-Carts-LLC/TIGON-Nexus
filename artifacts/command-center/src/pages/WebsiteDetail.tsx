import { useParams } from "wouter";
import { 
  useGetWebsite, 
  getGetWebsiteQueryKey,
  useGetWebsiteMetrics, 
  getGetWebsiteMetricsQueryKey,
  useGetWebsiteTopQueries, 
  getGetWebsiteTopQueriesQueryKey 
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, ArrowUpRight, ArrowDownRight, ExternalLink } from "lucide-react";
import { Link } from "wouter";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { format, parseISO } from "date-fns";

export default function WebsiteDetail() {
  const params = useParams();
  const id = Number(params.id);

  const { data: website, isLoading: isLoadingWebsite } = useGetWebsite(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteQueryKey(id) }
  });

  const { data: metrics, isLoading: isLoadingMetrics } = useGetWebsiteMetrics(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteMetricsQueryKey(id) }
  });

  const { data: queries, isLoading: isLoadingQueries } = useGetWebsiteTopQueries(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteTopQueriesQueryKey(id) }
  });

  if (isLoadingWebsite) {
    return <div className="space-y-6"><Skeleton className="h-10 w-[200px]" /><Skeleton className="h-[400px] w-full" /></div>;
  }

  if (!website) {
    return <div className="text-center py-12 text-muted-foreground">Website not found</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-6 w-6" />
        </Link>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{website.domain}</h1>
          <div className="flex items-center gap-2 mt-1">
            <Badge variant={website.dataStatus === 'synced' ? 'default' : 'secondary'}>{website.dataStatus}</Badge>
            <span className="text-sm text-muted-foreground">Health: {website.healthScore}</span>
            {website.tags?.map(tag => <Badge key={tag} variant="outline" className="text-xs">{tag}</Badge>)}
          </div>
        </div>
        <div className="ml-auto">
           <a href={`https://${website.domain}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-primary hover:underline text-sm font-medium">
             Visit Site <ExternalLink className="h-4 w-4" />
           </a>
        </div>
      </div>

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

      <Card>
        <CardHeader>
          <CardTitle>Performance Trends</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-[350px] w-full">
            {isLoadingMetrics ? (
              <Skeleton className="h-full w-full" />
            ) : metrics?.daily?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={metrics.daily} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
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
                <TableHead>Query</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
                <TableHead className="text-right">Impressions</TableHead>
                <TableHead className="text-right">CTR</TableHead>
                <TableHead className="text-right">Pos</TableHead>
                <TableHead className="text-center">Trend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoadingQueries ? (
                <TableRow><TableCell colSpan={6} className="text-center py-4"><Skeleton className="h-6 w-[200px] mx-auto" /></TableCell></TableRow>
              ) : queries?.length ? (
                queries.map((q, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{q.query}</TableCell>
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
                <TableRow><TableCell colSpan={6} className="text-center py-4 text-muted-foreground">No query data available.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
