import { useMemo } from "react";
import { useParams, Link } from "wouter";
import { format, parseISO } from "date-fns";
import {
  useGetAiVisibility,
  getGetAiVisibilityQueryKey,
  type AiVisibilityDetail,
  type AiRobotsFinding,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LineChart,
  Line,
} from "recharts";
import {
  Sparkles,
  Bot,
  FileText,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  ExternalLink,
  Globe,
  Star,
  Lightbulb,
} from "lucide-react";

// ── Recommendation engine (derived client-side from detail data) ──────────────
type Rec = {
  priority: "critical" | "high" | "medium" | "low";
  title: string;
  detail: string;
  action: string;
};

function deriveRecommendations(d: AiVisibilityDetail): Rec[] {
  const recs: Rec[] = [];

  if (d.invisible) {
    recs.push({
      priority: "critical",
      title: "Site is invisible to AI crawlers",
      detail:
        "No AI crawler requests were detected in the last 7 days. The site may be blocking bots, have low traffic, or lack Cloudflare analytics data.",
      action:
        "Check robots.txt for Disallow rules targeting AI bots, verify the site is indexed, and ensure Cloudflare is active.",
    });
  }

  for (const f of d.robotsAudit) {
    if (f.fileType === "robots_txt" && f.status === "blocked" && f.bot) {
      const botLabel = f.bot
        .replace("gptbot", "GPTBot")
        .replace("claudebot", "ClaudeBot")
        .replace("google_extended", "Google-Extended")
        .replace("perplexitybot", "PerplexityBot")
        .replace("bingbot_copilot", "Bingbot")
        .replace("amazonbot", "Amazonbot")
        .replace("bytespider", "Bytespider");
      recs.push({
        priority: f.severity === "high" ? "high" : "medium",
        title: `Unblock ${botLabel} in robots.txt`,
        detail: f.detail,
        action: `Remove or adjust the Disallow rule for ${botLabel} in your robots.txt file to allow this AI assistant to crawl your content.`,
      });
    }
  }

  const llmsFinding = d.robotsAudit.find((f) => f.fileType === "llms_txt");
  if (!llmsFinding || llmsFinding.status === "missing") {
    recs.push({
      priority: "medium",
      title: "Add an llms.txt file",
      detail:
        "llms.txt is a new standard that guides AI assistants to your most important pages, products, and contact information.",
      action:
        'Create /llms.txt at your domain root. Include sections like # Products, # Locations, # Contact with key page URLs. See llmstxt.org for the spec.',
    });
  } else if (llmsFinding.status === "warning") {
    recs.push({
      priority: "low",
      title: "Improve your llms.txt coverage",
      detail: llmsFinding.detail,
      action:
        "Add missing sections (e.g. # Products, # Locations, # FAQ) to your llms.txt so AI assistants can surface your full content.",
    });
  }

  if (d.citations.totalKeywords > 0 && d.citations.citationRatePct < 30) {
    recs.push({
      priority: "high",
      title: "Low AI Overview citation rate",
      detail: `Only ${d.citations.citationRatePct}% of tracked keywords cite this site in AI Overviews. Competitors are being recommended instead.`,
      action:
        "Add structured data (FAQPage, LocalBusiness, Product schemas), create concise answer-style content for each tracked keyword, and build authoritative backlinks.",
    });
  } else if (d.citations.totalKeywords > 0 && d.citations.citationRatePct < 60) {
    recs.push({
      priority: "medium",
      title: "Grow AI Overview presence",
      detail: `Citation rate is ${d.citations.citationRatePct}% — room to capture more keyword coverage.`,
      action:
        "Expand FAQ sections on key product/location pages and add LocalBusiness structured data to improve AI Overview eligibility.",
    });
  }

  const activeBotCount = d.byBot.length;
  if (!d.invisible && activeBotCount < 3) {
    recs.push({
      priority: "medium",
      title: "Low AI bot diversity",
      detail: `Only ${activeBotCount} of 7 named AI crawlers are active on this site.`,
      action:
        "Ensure robots.txt allows all major AI bots. Make key pages (homepage, products, locations) easily crawlable with clean HTML and fast load times.",
    });
  }

  const uncitedKeywords = d.citations.keywords.filter((k) => !k.cited);
  if (uncitedKeywords.length >= 3) {
    recs.push({
      priority: "low",
      title: `${uncitedKeywords.length} keywords have no AI Overview citation`,
      detail:
        "These keywords have active AI Overviews but this site is not being cited for any of them.",
      action:
        `Target these keywords with dedicated landing pages: ${uncitedKeywords.slice(0, 3).map((k) => `"${k.keyword}"`).join(", ")}${uncitedKeywords.length > 3 ? ` +${uncitedKeywords.length - 3} more` : ""}.`,
    });
  }

  const PRIORITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
  return recs.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
}

// ── Style helpers ─────────────────────────────────────────────────────────────
function scoreStyle(score: number | null): string {
  if (score == null) return "bg-muted text-muted-foreground border-border";
  if (score >= 75) return "bg-emerald-500/15 text-emerald-500 border-emerald-500/30";
  if (score >= 50) return "bg-amber-500/15 text-amber-500 border-amber-500/30";
  return "bg-destructive/15 text-destructive border-destructive/30";
}

function severityStyle(s: AiRobotsFinding["severity"]): string {
  if (s === "critical") return "bg-destructive/15 text-destructive border-destructive/30";
  if (s === "high") return "bg-orange-500/15 text-orange-500 border-orange-500/30";
  if (s === "medium") return "bg-amber-500/15 text-amber-500 border-amber-500/30";
  return "bg-muted text-muted-foreground border-border";
}

function statusIcon(status: AiRobotsFinding["status"]) {
  if (status === "ok") return <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />;
  if (status === "blocked") return <XCircle className="h-4 w-4 text-destructive shrink-0" />;
  return <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />;
}

function recPriorityStyle(p: Rec["priority"]): string {
  if (p === "critical") return "bg-destructive/15 text-destructive border-destructive/30";
  if (p === "high") return "bg-orange-500/15 text-orange-500 border-orange-500/30";
  if (p === "medium") return "bg-amber-500/15 text-amber-500 border-amber-500/30";
  return "bg-muted text-muted-foreground border-border";
}

const BOT_COLORS = [
  "hsl(184 100% 40%)",
  "hsl(217 91% 60%)",
  "hsl(142 71% 45%)",
  "hsl(38 92% 50%)",
  "hsl(271 81% 56%)",
  "hsl(0 72% 51%)",
  "hsl(199 89% 48%)",
  "hsl(215 16% 47%)",
];

// ── Page ─────────────────────────────────────────────────────────────────────
export default function AiSearchDetail() {
  const { id } = useParams<{ id: string }>();
  const websiteId = Number(id);

  const { data, isLoading } = useGetAiVisibility(websiteId, {
    query: { enabled: !!websiteId, queryKey: getGetAiVisibilityQueryKey(websiteId) },
  });

  const recommendations = useMemo(() => (data ? deriveRecommendations(data) : []), [data]);

  const trendData = useMemo(
    () =>
      (data?.trend ?? []).map((t) => ({
        date: t.date,
        label: format(parseISO(t.date), "MMM d"),
        requests: t.requests,
      })),
    [data?.trend],
  );

  const citationTrend = useMemo(
    () =>
      (data?.citations.trend ?? []).map((t) => ({
        date: t.date,
        label: format(parseISO(t.date), "MMM d"),
        rate: t.citationRatePct,
      })),
    [data?.citations.trend],
  );

  const botChartData = useMemo(
    () => (data?.byBot ?? []).map((b) => ({ name: b.label.split(" ")[0], requests: b.requests7d, label: b.label })),
    [data?.byBot],
  );

  if (!websiteId) return <div className="text-muted-foreground p-8">Invalid site ID.</div>;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <Link href="/ai-search" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-3">
          <ArrowLeft className="h-3.5 w-3.5" /> AI Search Visibility
        </Link>
        {isLoading ? (
          <Skeleton className="h-8 w-64" />
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <Sparkles className="h-6 w-6 shrink-0" />
              {data?.domain}
            </h1>
            {data && (
              <a
                href={`https://${data.domain}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
              >
                <Globe className="h-3.5 w-3.5" /> Visit site <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
        <p className="text-muted-foreground mt-1 text-sm">
          AI crawler activity, AI Overview citations, and robots.txt / llms.txt readiness.
        </p>
      </div>

      {/* Score + KPI tiles */}
      {isLoading ? (
        <Skeleton className="h-[120px] w-full" />
      ) : data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="pt-5">
              <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">AI Visibility Score</div>
              <Badge variant="outline" className={`text-2xl font-bold px-3 py-1 ${scoreStyle(data.aiVisibilityScore)}`}>
                {data.aiVisibilityScore ?? "—"}
              </Badge>
              {data.invisible && (
                <div className="text-xs text-destructive mt-1">Invisible to AI</div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">AI Requests (7d)</div>
              <div className="text-2xl font-bold">{data.totalRequests7d.toLocaleString()}</div>
              <div className="text-xs text-muted-foreground">{data.activeBots} / 7 bots active</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">AI Overview Citation</div>
              <div className="text-2xl font-bold">{data.citations.citationRatePct}%</div>
              <div className="text-xs text-muted-foreground">
                {data.citations.citedCount} / {data.citations.totalKeywords} keywords
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Classic Search (7d)</div>
              <div className="text-2xl font-bold">{(data.classicVsAi.clicks7d ?? 0).toLocaleString()}</div>
              <div className="text-xs text-muted-foreground">clicks · {(data.classicVsAi.impressions7d ?? 0).toLocaleString()} impressions</div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Score breakdown */}
      {data && !isLoading && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Score Breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                {
                  label: "Crawler Coverage",
                  weight: "45%",
                  value: Math.round((data.activeBots / 7) * 100),
                  desc: `${data.activeBots} of 7 AI bots crawling`,
                  color: "bg-cyan-500",
                },
                {
                  label: "AI Overview Citations",
                  weight: "35%",
                  value: data.citations.citationRatePct,
                  desc: `${data.citations.citedCount} / ${data.citations.totalKeywords} keywords cited`,
                  color: "bg-blue-500",
                },
                {
                  label: "Robots Readiness",
                  weight: "20%",
                  value: Math.max(0, 100 - data.robotsAudit.filter((f) => f.status === "blocked").length * 15 - (data.robotsAudit.some((f) => f.fileType === "llms_txt" && f.status === "missing") ? 10 : 0)),
                  desc: `${data.robotsAudit.filter((f) => f.status === "blocked").length} blocked · ${data.robotsAudit.some((f) => f.fileType === "llms_txt" && f.status === "missing") ? "no llms.txt" : "llms.txt present"}`,
                  color: "bg-emerald-500",
                },
              ].map(({ label, weight, value, desc, color }) => (
                <div key={label} className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="font-medium">{label}</span>
                    <span className="text-muted-foreground">{weight} weight · {value}/100</span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${value}%` }} />
                  </div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Recommendations */}
      {!isLoading && recommendations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Lightbulb className="h-4 w-4" /> Recommendations
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {recommendations.map((rec, i) => (
              <div key={i} className="flex gap-3 p-3 rounded-lg border bg-card">
                <Badge variant="outline" className={`shrink-0 mt-0.5 text-[10px] uppercase ${recPriorityStyle(rec.priority)}`}>
                  {rec.priority}
                </Badge>
                <div className="min-w-0">
                  <div className="font-medium text-sm">{rec.title}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{rec.detail}</div>
                  <div className="text-xs mt-1.5 text-foreground/80 border-l-2 border-primary/40 pl-2">{rec.action}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* AI Crawler trend */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Bot className="h-4 w-4" /> AI Crawler Requests (Daily Trend)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-[200px] w-full" />
            ) : trendData.length > 1 ? (
              <div className="h-[200px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="aiGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="hsl(184 100% 40%)" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="hsl(184 100% 40%)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    <Tooltip
                      contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 12 }}
                      formatter={(v: number) => [v.toLocaleString(), "Requests"]}
                    />
                    <Area type="monotone" dataKey="requests" stroke="hsl(184 100% 40%)" fill="url(#aiGrad)" strokeWidth={2} dot={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[200px] flex items-center justify-center text-muted-foreground text-sm">
                No trend data yet.
              </div>
            )}
          </CardContent>
        </Card>

        {/* Per-bot breakdown bar chart */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Bot className="h-4 w-4" /> Requests by Bot (7d)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-[200px] w-full" />
            ) : botChartData.length ? (
              <div className="h-[200px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={botChartData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    <Tooltip
                      contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 12 }}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.label ?? ""}
                      formatter={(v: number) => [v.toLocaleString(), "Requests"]}
                    />
                    <Bar dataKey="requests" radius={[4, 4, 0, 0]}>
                      {botChartData.map((_, i) => (
                        <Cell key={i} fill={BOT_COLORS[i % BOT_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[200px] flex items-center justify-center text-muted-foreground text-sm">
                No bot activity detected.
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Per-bot detail table */}
      {!isLoading && (data?.byBot ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Bot className="h-4 w-4" /> Crawler Activity by Bot
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>AI Assistant</TableHead>
                  <TableHead className="text-right">Requests (7d)</TableHead>
                  <TableHead className="text-right">Pages Crawled</TableHead>
                  <TableHead className="text-right">Share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data!.byBot.map((b, i) => (
                  <TableRow key={b.bot}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: BOT_COLORS[i % BOT_COLORS.length] }} />
                        {b.label}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono">{b.requests7d.toLocaleString()}</TableCell>
                    <TableCell className="text-right font-mono">{b.pagesCrawled7d.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{b.sharePct}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* AI Overview Citations */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Star className="h-4 w-4" /> AI Overview Citations
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <Skeleton className="h-[220px] w-full" />
            ) : (
              <>
                {citationTrend.length > 1 && (
                  <div className="h-[120px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={citationTrend} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} unit="%" />
                        <Tooltip
                          contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 6, fontSize: 12 }}
                          formatter={(v: number) => [`${v}%`, "Citation rate"]}
                        />
                        <Line type="monotone" dataKey="rate" stroke="hsl(217 91% 60%)" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {data!.citations.keywords.length > 0 ? (
                  <div className="space-y-1.5 max-h-[280px] overflow-y-auto">
                    {data!.citations.keywords.map((k) => (
                      <div key={k.keyword} className="flex flex-wrap items-center justify-between gap-y-2 gap-2 text-sm py-1 border-b border-border/50 last:border-0">
                        <span className="truncate text-muted-foreground">{k.keyword}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {k.cited ? (
                            <Badge variant="outline" className="text-[10px] bg-emerald-500/15 text-emerald-500 border-emerald-500/30">
                              <CheckCircle2 className="h-3 w-3 mr-1" /> Cited
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] bg-muted text-muted-foreground">
                              Not cited
                            </Badge>
                          )}
                          {k.ownerDomain && !k.cited && (
                            <span className="text-[11px] text-muted-foreground">→ {k.ownerDomain}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-6 text-muted-foreground text-sm">
                    No SERP tracking data yet. Run a SERP scan to populate AI Overview citations.
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Robots / llms.txt audit */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="h-4 w-4" /> robots.txt / llms.txt Audit
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-[220px] w-full" />
            ) : data!.robotsAudit.length > 0 ? (
              <div className="space-y-2">
                {data!.robotsAudit.map((f, i) => (
                  <div key={i} className="flex gap-3 p-3 rounded-md border bg-muted/20">
                    {statusIcon(f.status)}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-semibold">
                          {f.fileType === "robots_txt" ? "robots.txt" : "llms.txt"}
                        </span>
                        {f.bot && (
                          <span className="text-xs text-muted-foreground">({f.bot})</span>
                        )}
                        <Badge variant="outline" className={`text-[10px] ${severityStyle(f.severity)}`}>
                          {f.severity}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{f.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-6 text-muted-foreground text-sm">
                No audit data. Run a visibility check to populate findings.
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top AI-crawled pages */}
      {!isLoading && (data?.topPages ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Globe className="h-4 w-4" /> Top Pages Crawled by AI (7d estimate)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data!.topPages.map((p, i) => {
                const maxReq = data!.topPages[0]?.estRequests ?? 1;
                return (
                  <div key={p.pageUrl} className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground w-4 shrink-0">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <a
                        href={p.pageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-primary hover:underline truncate block"
                      >
                        {p.pageUrl}
                      </a>
                      <div className="h-1.5 bg-muted rounded-full mt-1 overflow-hidden">
                        <div
                          className="h-full bg-cyan-500/70 rounded-full"
                          style={{ width: `${Math.round((p.estRequests / maxReq) * 100)}%` }}
                        />
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0 w-16 text-right font-mono">
                      ~{p.estRequests.toLocaleString()} req
                    </span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
