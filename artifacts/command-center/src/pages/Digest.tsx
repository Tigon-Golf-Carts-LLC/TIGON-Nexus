import { useGetAiDigest, useGenerateAiDigest, useGetMe, getGetAiDigestQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Newspaper, Bot, Zap, RefreshCw, Calendar } from "lucide-react";
import { format, parseISO } from "date-fns";

export default function Digest() {
  const { data: digest, isLoading } = useGetAiDigest({
    query: { queryKey: getGetAiDigestQueryKey() }
  });
  const generateDigest = useGenerateAiDigest();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const handleGenerate = () => {
    generateDigest.mutate(undefined, {
      onSuccess: () => {
        toast({ title: "Digest Generated", description: "Your weekly digest is ready." });
        queryClient.invalidateQueries({ queryKey: getGetAiDigestQueryKey() });
      },
      onError: (err: any) => {
        toast({ title: "Generation Failed", description: err.message, variant: "destructive" });
      }
    });
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Weekly Digest</h1>
          <p className="text-muted-foreground mt-2">AI-curated summary of your portfolio's performance.</p>
        </div>
        {isAdmin && (
          <Button onClick={handleGenerate} disabled={generateDigest.isPending}>
            {generateDigest.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Bot className="mr-2 h-4 w-4" />}
            Generate Digest
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-[200px]" />
          <Skeleton className="h-[400px]" />
        </div>
      ) : !digest ? (
        <Card className="text-center py-12">
          <CardContent>
            <Newspaper className="h-12 w-12 mx-auto text-muted-foreground mb-4 opacity-20" />
            <h3 className="text-lg font-medium">No Digest Available</h3>
            <p className="text-sm text-muted-foreground mt-1 mb-4">
              {isAdmin
                ? "You haven't generated a digest for this week yet."
                : "No digest has been generated for this week yet. The weekly digest is published automatically every Monday."}
            </p>
            {isAdmin && (
              <Button onClick={handleGenerate} disabled={generateDigest.isPending}>
                Generate Now
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-primary" />
                Week of {format(parseISO(digest.weekOf), "MMMM d, yyyy")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-lg leading-relaxed">{digest.summary}</p>
            </CardContent>
          </Card>

          <h3 className="text-xl font-bold tracking-tight mt-8 mb-4">Top Actions for the Week</h3>
          <div className="space-y-4">
            {digest.topActions.map((action, i) => (
              <Card key={i}>
                <CardContent className="p-4 flex items-start gap-4">
                  <div className="flex items-center justify-center h-8 w-8 rounded-full bg-primary/10 text-primary font-bold shrink-0">
                    {i + 1}
                  </div>
                  <div className="space-y-1">
                    <h4 className="font-medium text-base">{action.title}</h4>
                    {action.domain && <div className="text-xs text-primary font-medium">{action.domain}</div>}
                    <div className="text-sm text-muted-foreground mt-2 flex items-center gap-1">
                      <Zap className="h-3 w-3" /> Impact: {action.expectedImpact}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}