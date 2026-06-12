import { useGetAiResults, getGetAiResultsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { TrendingUp, TrendingDown, Minus, ArrowRight } from "lucide-react";
import { format, parseISO } from "date-fns";

export default function Results() {
  const { data: results, isLoading } = useGetAiResults({
    query: { queryKey: getGetAiResultsQueryKey() }
  });

  // All deltas from the API are improvement-oriented: positive = better
  // (position is already inverted server-side, so a positive value = rank gain).
  const renderDelta = (
    delta?: number | null,
    opts: { percent?: boolean; decimals?: number } = {},
  ) => {
    const { percent = false, decimals = 0 } = opts;
    const suffix = percent ? "%" : "";
    if (delta === null || delta === undefined) return <span className="text-muted-foreground">-</span>;
    if (delta === 0) return <span className="text-muted-foreground flex items-center"><Minus className="h-3 w-3 mr-1" /> 0{suffix}</span>;
    if (delta > 0) {
      return <span className="text-emerald-500 flex items-center"><TrendingUp className="h-3 w-3 mr-1" /> +{delta.toFixed(decimals)}{suffix}</span>;
    }
    return <span className="text-destructive flex items-center"><TrendingDown className="h-3 w-3 mr-1" /> {delta.toFixed(decimals)}{suffix}</span>;
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">AI Results</h1>
        <p className="text-muted-foreground mt-2">Track the impact of completed AI insights over time.</p>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : !results || results.length === 0 ? (
        <Card className="text-center py-12">
          <CardContent>
            <TrendingUp className="h-12 w-12 mx-auto text-muted-foreground mb-4 opacity-20" />
            <h3 className="text-lg font-medium">No Results Yet</h3>
            <p className="text-sm text-muted-foreground mt-1">
              Mark AI insights as "Done" to start tracking their impact here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {results.map((result, i) => (
            <Card key={i}>
              <CardHeader className="pb-2">
                <div className="flex justify-between items-start">
                  <div>
                    <CardTitle className="text-lg">{result.insight.title}</CardTitle>
                    {result.insight.websiteDomain && (
                      <CardDescription className="text-primary font-medium mt-1">
                        {result.insight.websiteDomain}
                      </CardDescription>
                    )}
                  </div>
                  <Badge variant="outline">
                    Done {result.insight.doneAt ? format(parseISO(result.insight.doneAt), "MMM d, yyyy") : ""}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4 bg-muted/20 p-4 rounded-lg">
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Clicks Impact</div>
                    <div className="font-semibold text-lg">{renderDelta(result.clicksDelta)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Impressions Impact</div>
                    <div className="font-semibold text-lg">{renderDelta(result.impressionsDelta)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">CTR Impact</div>
                    <div className="font-semibold text-lg">{renderDelta(result.ctrDelta, { percent: true, decimals: 2 })}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Position Impact</div>
                    <div className="font-semibold text-lg">{renderDelta(result.positionDelta, { decimals: 1 })}</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}