import { useState } from "react";
import { Link } from "wouter";
import { 
  useListAiInsights, 
  useGenerateAiInsights, 
  useUpdateAiInsight,
  useMarkAllAiInsightsReviewed,
  useGetMe,
  useGetLastAiRun,
  useGetCompetitorMovements,
  getGetCompetitorMovementsQueryKey,
  getListAiInsightsQueryKey,
  getGetLastAiRunQueryKey,
  AiInsight,
  AiInsightCategory,
  AiInsightPriority,
  AiInsightScope
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  Bot, 
  RefreshCw, 
  Check, 
  Clock, 
  X, 
  TrendingUp, 
  TrendingDown, 
  AlertTriangle, 
  Zap, 
  LineChart,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { format, formatDistanceToNow } from "date-fns";

interface AiInsightsProps {
  scope: AiInsightScope;
  websiteId?: number;
}

export function AiInsights({ scope, websiteId }: AiInsightsProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"active" | "done" | "dismissed" | "snoozed">("active");
  const [lostKwOpen, setLostKwOpen] = useState<Record<number, boolean>>({});
  const [gainedKwOpen, setGainedKwOpen] = useState<Record<number, boolean>>({});

  // Fetch competitor movements once for the site so declining/working insights
  // can show the exact keywords lost or gained rather than just a count.
  const { data: movements } = useGetCompetitorMovements(
    websiteId!,
    "week",
    { query: { enabled: !!websiteId, queryKey: getGetCompetitorMovementsQueryKey(websiteId!, "week") } },
  );
  const lostKeywords = movements?.movements ?? [];
  const gainedKeywords = movements?.gainedMovements ?? [];

  const { data: insights, isLoading } = useListAiInsights({ scope, websiteId, status: filter }, {
    query: { queryKey: getListAiInsightsQueryKey({ scope, websiteId, status: filter }) }
  });

  const { data: lastRun } = useGetLastAiRun({ scope, websiteId }, {
    query: { queryKey: getGetLastAiRunQueryKey({ scope, websiteId }) }
  });

  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const generateInsights = useGenerateAiInsights();
  const updateInsight = useUpdateAiInsight();
  const markAllReviewed = useMarkAllAiInsightsReviewed();

  const handleMarkAllReviewed = () => {
    markAllReviewed.mutate(
      { data: { scope, websiteId } },
      {
        onSuccess: (data) => {
          toast({
            title: "Reviewed",
            description: data.count > 0
              ? `Marked ${data.count} insight(s) reviewed & fixed.`
              : "No active insights to review.",
          });
          queryClient.invalidateQueries({
            queryKey: getListAiInsightsQueryKey(),
          });
        },
        onError: (err: any) => {
          toast({ title: "Failed", description: err.message, variant: "destructive" });
        },
      },
    );
  };

  const handleGenerate = (force: boolean = false) => {
    generateInsights.mutate(
      { data: { scope, websiteId, force } },
      {
        onSuccess: (data) => {
          toast({ 
            title: "Insights Generated", 
            description: data.cached ? "Loaded from cache" : `Generated ${data.insights.length} new insights.` 
          });
          queryClient.invalidateQueries({ queryKey: getListAiInsightsQueryKey({ scope, websiteId, status: filter }) });
          queryClient.invalidateQueries({ queryKey: getGetLastAiRunQueryKey({ scope, websiteId }) });
        },
        onError: (err: any) => {
          toast({ title: "Generation Failed", description: err.message, variant: "destructive" });
        }
      }
    );
  };

  const handleStatusUpdate = (insightId: number, status: "new" | "done" | "dismissed" | "snoozed") => {
    updateInsight.mutate(
      { insightId, data: { status } },
      {
        onSuccess: () => {
          toast({ title: "Insight Updated" });
          queryClient.invalidateQueries({ queryKey: getListAiInsightsQueryKey({ scope, websiteId, status: filter }) });
        },
        onError: (err: any) => {
          toast({ title: "Update Failed", description: err.message, variant: "destructive" });
        }
      }
    );
  };

  const getCategoryIcon = (category: AiInsightCategory) => {
    switch (category) {
      case "working": return <TrendingUp className="h-4 w-4 text-emerald-500" />;
      case "declining": return <TrendingDown className="h-4 w-4 text-destructive" />;
      case "gap": return <AlertTriangle className="h-4 w-4 text-amber-500" />;
      case "quick_win": return <Zap className="h-4 w-4 text-indigo-500" />;
      case "trend": return <LineChart className="h-4 w-4 text-blue-500" />;
    }
  };

  return (
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="space-y-1">
          <CardTitle className="text-xl flex items-center gap-2">
            <Bot className="h-6 w-6 text-primary" />
            AI Intelligence
          </CardTitle>
          <CardDescription>
            Analyzed {scope === 'portfolio' ? 'your entire portfolio' : 'this website\'s performance'}
          </CardDescription>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            {lastRun ? (
              <span>
                Last analyzed {formatDistanceToNow(new Date(lastRun.createdAt), { addSuffix: true })}
                {" · "}
                {format(new Date(lastRun.createdAt), "MMM d, yyyy 'at' h:mm a")}
              </span>
            ) : (
              <span>Not analyzed yet — run an analysis to get started</span>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          {filter === "active" && insights && insights.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllReviewed}
              disabled={markAllReviewed.isPending}
            >
              <CheckCheck className="mr-2 h-4 w-4" />
              Mark all reviewed
            </Button>
          )}
          <Button 
            variant="outline" 
            size="sm" 
            onClick={() => handleGenerate(false)} 
            disabled={generateInsights.isPending}
          >
            {generateInsights.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Bot className="mr-2 h-4 w-4" />}
            Analyze
          </Button>
          {isAdmin && (
            <Button 
              variant="default" 
              size="sm" 
              onClick={() => handleGenerate(true)} 
              disabled={generateInsights.isPending}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${generateInsights.isPending ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex gap-2 mb-4">
          {(["active", "done", "snoozed", "dismissed"] as const).map(f => (
            <Badge 
              key={f}
              variant={filter === f ? "default" : "outline"}
              className="cursor-pointer capitalize"
              onClick={() => setFilter(f)}
            >
              {f}
            </Badge>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-[120px] w-full" />
            <Skeleton className="h-[120px] w-full" />
          </div>
        ) : !insights || insights.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Bot className="h-12 w-12 mx-auto mb-3 opacity-20" />
            No {filter} insights found.
          </div>
        ) : (
          <div className="space-y-4">
            {insights.map(insight => (
              <Card key={insight.id} className="bg-card border-border overflow-hidden">
                <div className="p-4 flex flex-col md:flex-row gap-4 justify-between">
                  <div className="space-y-2 flex-1">
                    <div className="flex items-start gap-2">
                      <div className="mt-1 bg-background p-1.5 rounded-md border">
                        {getCategoryIcon(insight.category)}
                      </div>
                      <div>
                        <h4 className="font-semibold text-base">{insight.title}</h4>
                        {insight.websiteDomain && scope === 'portfolio' && (
                          <div className="text-xs font-medium text-primary mb-1">
                            {insight.websiteDomain}
                          </div>
                        )}
                        <p className="text-sm text-muted-foreground mt-1">
                          {insight.summary}
                        </p>
                      </div>
                    </div>
                    
                    {insight.expectedImpact && (
                      <div className="text-xs bg-muted/50 text-muted-foreground p-2 rounded inline-block mt-2">
                        <span className="font-medium">Expected Impact:</span> {insight.expectedImpact}
                      </div>
                    )}

                    {insight.actionPlan && insight.actionPlan.length > 0 && (
                      <div className="mt-3 pl-9">
                        <h5 className="text-xs font-semibold mb-2 uppercase tracking-wider text-muted-foreground">Recommended Actions</h5>
                        <ul className="space-y-2">
                          {insight.actionPlan.map((step, idx) => (
                            <li key={idx} className="text-sm">
                              <span className="font-medium mr-2">{idx + 1}.</span>
                              {step.step}
                              {step.detail && <span className="text-muted-foreground ml-1">- {step.detail}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Lost-keyword drill-down for site-scoped declining insights */}
                    {insight.category === "declining" && !!websiteId && lostKeywords.length > 0 && (
                      <div className="mt-3 pl-9">
                        <button
                          type="button"
                          onClick={() => setLostKwOpen((prev) => ({ ...prev, [insight.id]: !prev[insight.id] }))}
                          className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          {lostKwOpen[insight.id]
                            ? <ChevronUp className="h-3.5 w-3.5" />
                            : <ChevronDown className="h-3.5 w-3.5" />}
                          {lostKwOpen[insight.id] ? "Hide" : "Show"} {lostKeywords.length} lost keyword{lostKeywords.length !== 1 ? "s" : ""} this week
                        </button>

                        {lostKwOpen[insight.id] && (
                          <div className="mt-2 rounded-md border bg-muted/30 overflow-auto max-h-64">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b bg-muted/60 text-muted-foreground">
                                  <th className="text-left px-3 py-1.5 font-medium">Keyword</th>
                                  <th className="text-center px-3 py-1.5 font-medium">Our rank</th>
                                  <th className="text-left px-3 py-1.5 font-medium">Taken by</th>
                                  <th className="text-center px-3 py-1.5 font-medium">Their rank</th>
                                </tr>
                              </thead>
                              <tbody>
                                {lostKeywords.map((m, i) => (
                                  <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                                    <td className="px-3 py-1.5 font-medium max-w-[200px] truncate">
                                      <Link
                                        href={`/websites/${websiteId}/competitors?keyword=${encodeURIComponent(m.keyword)}#sov-keyword-rankings`}
                                        className="hover:underline text-primary"
                                      >
                                        {m.keyword}
                                      </Link>
                                    </td>
                                    <td className="px-3 py-1.5 text-center text-muted-foreground">
                                      {m.ourPreviousPosition != null ? (
                                        <span className="flex items-center justify-center gap-1">
                                          #{m.ourPreviousPosition}
                                          <ArrowRight className="h-3 w-3" />
                                          <span className="text-destructive font-medium">#{m.ourCurrentPosition}</span>
                                        </span>
                                      ) : (
                                        <span className="text-destructive font-medium">#{m.ourCurrentPosition ?? "—"}</span>
                                      )}
                                    </td>
                                    <td className="px-3 py-1.5 text-muted-foreground max-w-[160px] truncate">
                                      {m.takenByLabel || m.takenByDomain || "—"}
                                    </td>
                                    <td className="px-3 py-1.5 text-center font-medium text-emerald-600 dark:text-emerald-400">
                                      #{m.takenByCurrentPosition ?? "—"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Gained-keyword drill-down for site-scoped working insights */}
                    {insight.category === "working" && !!websiteId && gainedKeywords.length > 0 && (
                      <div className="mt-3 pl-9">
                        <button
                          type="button"
                          onClick={() => setGainedKwOpen((prev) => ({ ...prev, [insight.id]: !prev[insight.id] }))}
                          className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          {gainedKwOpen[insight.id]
                            ? <ChevronUp className="h-3.5 w-3.5" />
                            : <ChevronDown className="h-3.5 w-3.5" />}
                          {gainedKwOpen[insight.id] ? "Hide" : "Show"} {gainedKeywords.length} gained keyword{gainedKeywords.length !== 1 ? "s" : ""} this week
                        </button>

                        {gainedKwOpen[insight.id] && (
                          <div className="mt-2 rounded-md border bg-muted/30 overflow-auto max-h-64">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b bg-muted/60 text-muted-foreground">
                                  <th className="text-left px-3 py-1.5 font-medium">Keyword</th>
                                  <th className="text-center px-3 py-1.5 font-medium">Our rank</th>
                                  <th className="text-left px-3 py-1.5 font-medium">Overtook</th>
                                  <th className="text-center px-3 py-1.5 font-medium">Their rank</th>
                                </tr>
                              </thead>
                              <tbody>
                                {gainedKeywords.map((m, i) => (
                                  <tr key={i} className="border-b last:border-0 hover:bg-muted/50">
                                    <td className="px-3 py-1.5 font-medium max-w-[200px] truncate">{m.keyword}</td>
                                    <td className="px-3 py-1.5 text-center text-muted-foreground">
                                      {m.ourPreviousPosition != null ? (
                                        <span className="flex items-center justify-center gap-1">
                                          #{m.ourPreviousPosition}
                                          <ArrowRight className="h-3 w-3" />
                                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">#{m.ourCurrentPosition}</span>
                                        </span>
                                      ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">#{m.ourCurrentPosition ?? "—"}</span>
                                      )}
                                    </td>
                                    <td className="px-3 py-1.5 text-muted-foreground max-w-[160px] truncate">
                                      {m.overtookLabel || m.overtookDomain || "—"}
                                    </td>
                                    <td className="px-3 py-1.5 text-center font-medium text-destructive">
                                      {m.overtookCurrentPosition != null ? `#${m.overtookCurrentPosition}` : "—"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {insight.status === "done" && insight.doneAt && (
                      <div className="mt-2 flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                        <Check className="h-3.5 w-3.5" />
                        <span>
                          Reviewed &amp; fixed
                          {insight.reviewedBy ? ` by ${insight.reviewedBy}` : ""} ·{" "}
                          {format(new Date(insight.doneAt), "MMM d, yyyy")}
                        </span>
                      </div>
                    )}
                  </div>
                  
                  <div className="flex flex-row md:flex-col gap-2 shrink-0 md:border-l md:pl-4 justify-start">
                    {filter === "active" && (
                      <>
                        <Button size="sm" variant="default" className="w-full" onClick={() => handleStatusUpdate(insight.id, "done")}>
                          <Check className="h-4 w-4 mr-2" /> Mark Done
                        </Button>
                        <Button size="sm" variant="outline" className="w-full" onClick={() => handleStatusUpdate(insight.id, "snoozed")}>
                          <Clock className="h-4 w-4 mr-2" /> Snooze
                        </Button>
                        <Button size="sm" variant="ghost" className="w-full text-muted-foreground" onClick={() => handleStatusUpdate(insight.id, "dismissed")}>
                          <X className="h-4 w-4 mr-2" /> Dismiss
                        </Button>
                      </>
                    )}
                    {filter !== "active" && (
                      <Button size="sm" variant="outline" className="w-full" onClick={() => handleStatusUpdate(insight.id, "new")}>
                        <RefreshCw className="h-4 w-4 mr-2" /> Reopen
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}