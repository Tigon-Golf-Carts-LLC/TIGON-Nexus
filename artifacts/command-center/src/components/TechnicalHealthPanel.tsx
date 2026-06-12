import {
  useGetTechnicalHealth,
  getGetTechnicalHealthQueryKey,
  type CwvSample,
  type TechnicalFinding,
  type StructuredDataResult,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Gauge, CheckCircle2, AlertTriangle, XCircle, Smartphone, Monitor } from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { format, parseISO } from "date-fns";

const SEVERITY_ORDER = ["critical", "high", "medium", "low"] as const;

const SEVERITY_STYLE: Record<string, string> = {
  critical: "bg-destructive/15 text-destructive border-destructive/30",
  high: "bg-orange-500/15 text-orange-500 border-orange-500/30",
  medium: "bg-amber-500/15 text-amber-500 border-amber-500/30",
  low: "bg-muted text-muted-foreground border-border",
};

const CWV_STATUS_STYLE: Record<string, string> = {
  good: "text-emerald-500",
  needs_improvement: "text-amber-500",
  poor: "text-destructive",
};

const SD_STATUS: Record<
  string,
  { label: string; icon: typeof CheckCircle2; className: string }
> = {
  valid: { label: "Valid", icon: CheckCircle2, className: "text-emerald-500" },
  warning: { label: "Warning", icon: AlertTriangle, className: "text-amber-500" },
  error: { label: "Error", icon: XCircle, className: "text-destructive" },
};

function scoreColor(score: number | null | undefined): string {
  if (score == null) return "text-muted-foreground";
  if (score >= 80) return "text-emerald-500";
  if (score >= 60) return "text-amber-500";
  return "text-destructive";
}

function humanizeIssueType(issueType: string): string {
  return issueType
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function humanizeSchema(schemaType: string): string {
  if (schemaType === "faq") return "FAQ";
  return humanizeIssueType(schemaType);
}

function CwvRow({ sample }: { sample: CwvSample }) {
  const DeviceIcon = sample.device === "mobile" ? Smartphone : Monitor;
  return (
    <div className="flex items-center justify-between gap-3 text-sm border-b border-border/50 py-2 last:border-0">
      <div className="flex items-center gap-2 min-w-0">
        <DeviceIcon className="h-4 w-4 text-muted-foreground shrink-0" />
        <span className="truncate" title={sample.pageUrl}>{sample.pageUrl}</span>
      </div>
      <div className="flex items-center gap-4 shrink-0 font-mono text-xs">
        <span title="Largest Contentful Paint">{(sample.lcpMs / 1000).toFixed(2)}s</span>
        <span title="Interaction to Next Paint">{sample.inpMs}ms</span>
        <span title="Cumulative Layout Shift">{sample.cls.toFixed(3)}</span>
        <span className={`font-semibold ${CWV_STATUS_STYLE[sample.status] ?? ""}`}>
          {sample.status === "needs_improvement" ? "NI" : sample.status === "good" ? "Good" : "Poor"}
        </span>
      </div>
    </div>
  );
}

export function TechnicalHealthPanel({ websiteId }: { websiteId: number }) {
  const { data, isLoading } = useGetTechnicalHealth(websiteId, {
    query: { enabled: !!websiteId, queryKey: getGetTechnicalHealthQueryKey(websiteId) },
  });

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Gauge className="h-5 w-5" /> Technical Health</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[300px] w-full" />
        </CardContent>
      </Card>
    );
  }

  if (!data || (!data.cwv.latest.length && !data.findings.items.length && !data.structuredData.items.length)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Gauge className="h-5 w-5" /> Technical Health</CardTitle>
          <CardDescription>Core Web Vitals, crawl findings, and structured-data validation.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground text-center py-6">
            No technical crawl data yet for this site.
          </div>
        </CardContent>
      </Card>
    );
  }

  const findingsBySeverity = SEVERITY_ORDER.map((sev) => ({
    severity: sev,
    items: data.findings.items.filter((f: TechnicalFinding) => f.severity === sev),
    count: data.findings.bySeverity[sev],
  })).filter((g) => g.count > 0);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2"><Gauge className="h-5 w-5" /> Technical Health</CardTitle>
          <CardDescription>
            Core Web Vitals, crawl findings, and structured-data validation
            {data.latestCrawlDate ? ` · crawled ${format(parseISO(data.latestCrawlDate), "MMM d, yyyy")}` : ""}.
          </CardDescription>
        </div>
        <div className="text-right shrink-0">
          <div className={`text-3xl font-bold ${scoreColor(data.technicalScore)}`}>
            {data.technicalScore ?? "—"}
          </div>
          <div className="text-xs text-muted-foreground uppercase tracking-wider">Tech Score</div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* CWV trend */}
        {data.cwv.trend.length > 0 && (
          <div>
            <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">
              Core Web Vitals Trend (mobile)
            </h4>
            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.cwv.trend} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(val) => format(parseISO(val), "MMM d")}
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    yAxisId="lcp"
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${(v / 1000).toFixed(1)}s`}
                  />
                  <YAxis
                    yAxisId="pass"
                    orientation="right"
                    domain={[0, 100]}
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      color: "hsl(var(--foreground))",
                    }}
                    labelFormatter={(val) => format(parseISO(val as string), "MMM d, yyyy")}
                    formatter={(value: number, name: string) =>
                      name === "LCP" ? [`${(value / 1000).toFixed(2)}s`, name] : [`${value}%`, name]
                    }
                  />
                  <Line yAxisId="lcp" type="monotone" dataKey="lcpMs" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} name="LCP" />
                  <Line yAxisId="pass" type="monotone" dataKey="passRate" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={false} name="Pass %" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Latest CWV per page */}
        {data.cwv.latest.length > 0 && (
          <div>
            <h4 className="text-sm font-medium mb-2 text-muted-foreground uppercase tracking-wider">
              Latest by Page <span className="normal-case font-normal">(LCP · INP · CLS)</span>
            </h4>
            <div>
              {data.cwv.latest.map((s, i) => (
                <CwvRow key={`${s.pageUrl}-${s.device}-${i}`} sample={s} />
              ))}
            </div>
          </div>
        )}

        {/* Crawl findings */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Crawl Findings</h4>
            <div className="flex items-center gap-1.5">
              {SEVERITY_ORDER.map((sev) =>
                data.findings.bySeverity[sev] > 0 ? (
                  <Badge key={sev} variant="outline" className={`text-xs capitalize ${SEVERITY_STYLE[sev]}`}>
                    {data.findings.bySeverity[sev]} {sev}
                  </Badge>
                ) : null,
              )}
            </div>
          </div>
          {findingsBySeverity.length > 0 ? (
            <div className="space-y-3">
              {findingsBySeverity.map((group) => (
                <div key={group.severity}>
                  {group.items.slice(0, 8).map((f, i) => (
                    <div key={`${f.issueType}-${f.pageUrl}-${i}`} className="flex items-start gap-2 text-sm py-1.5">
                      <Badge variant="outline" className={`text-[10px] capitalize shrink-0 ${SEVERITY_STYLE[f.severity]}`}>
                        {f.severity}
                      </Badge>
                      <div className="min-w-0">
                        <span className="font-medium">{humanizeIssueType(f.issueType)}</span>
                        <span className="text-muted-foreground"> — {f.detail}</span>
                        <div className="text-xs text-muted-foreground truncate" title={f.pageUrl}>{f.pageUrl}</div>
                      </div>
                    </div>
                  ))}
                  {group.items.length > 8 && (
                    <div className="text-xs text-muted-foreground pl-1 pt-1">
                      +{group.items.length - 8} more {group.severity}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-emerald-500">
              <CheckCircle2 className="h-4 w-4" /> No crawl issues detected.
            </div>
          )}
        </div>

        {/* Structured data */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Structured Data</h4>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1 text-emerald-500"><CheckCircle2 className="h-3.5 w-3.5" /> {data.structuredData.summary.valid}</span>
              <span className="flex items-center gap-1 text-amber-500"><AlertTriangle className="h-3.5 w-3.5" /> {data.structuredData.summary.warning}</span>
              <span className="flex items-center gap-1 text-destructive"><XCircle className="h-3.5 w-3.5" /> {data.structuredData.summary.error}</span>
            </div>
          </div>
          {data.structuredData.items.length > 0 ? (
            <div className="space-y-1.5">
              {data.structuredData.items.map((sd: StructuredDataResult, i) => {
                const meta = SD_STATUS[sd.status] ?? SD_STATUS.valid;
                const Icon = meta.icon;
                return (
                  <div key={`${sd.schemaType}-${sd.pageUrl}-${i}`} className="flex items-start gap-2 text-sm py-1">
                    <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${meta.className}`} />
                    <div className="min-w-0">
                      <span className="font-medium">{humanizeSchema(sd.schemaType)}</span>
                      <span className="text-muted-foreground"> — {sd.message}</span>
                      <div className="text-xs text-muted-foreground truncate" title={sd.pageUrl}>{sd.pageUrl}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">No structured-data markup detected.</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
