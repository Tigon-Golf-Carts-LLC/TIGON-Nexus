import { useState } from "react";
import {
  useGetSlackWebhook,
  getGetSlackWebhookQueryKey,
  useSetSlackWebhook,
  useDeleteSlackWebhook,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Slack } from "lucide-react";

export default function SlackWebhookCard() {
  const { data, isLoading } = useGetSlackWebhook({
    query: { queryKey: getGetSlackWebhookQueryKey() },
  });
  const setWebhook = useSetSlackWebhook();
  const deleteWebhook = useDeleteSlackWebhook();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [url, setUrl] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: getGetSlackWebhookQueryKey() });

  const handleSave = () => {
    if (!url.trim()) {
      toast({ title: "Enter a webhook URL", variant: "destructive" });
      return;
    }
    setWebhook.mutate(
      { data: { url: url.trim() } },
      {
        onSuccess: () => {
          toast({ title: "Slack webhook saved", description: "Slack deliveries are simulated and recorded." });
          setUrl("");
          refresh();
        },
        onError: (err: any) =>
          toast({ title: "Failed to save webhook", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleDelete = () => {
    deleteWebhook.mutate(undefined as any, {
      onSuccess: () => {
        toast({ title: "Slack webhook removed" });
        refresh();
      },
      onError: (err: any) =>
        toast({ title: "Failed to remove webhook", description: err.message, variant: "destructive" }),
    });
  };

  return (
    <Card className={data?.configured ? "border-primary/50 bg-primary/5" : ""}>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Slack className="h-5 w-5" /> Slack Alerts
          </CardTitle>
          <CardDescription>
            Incoming webhook for alert deliveries. Stored encrypted; deliveries are simulated.
          </CardDescription>
        </div>
        <Badge variant={data?.configured ? "default" : "secondary"}>
          {data?.configured ? "Configured" : "Not Configured"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : (
          <>
            {data?.configured && (
              <div className="rounded-md bg-muted p-3 font-mono text-xs">
                <span className="text-muted-foreground">Current: </span>
                <span className="break-all">{data.maskedUrl}</span>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="slack-webhook-url">Webhook URL</Label>
              <Input
                id="slack-webhook-url"
                placeholder="https://hooks.slack.com/services/..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSave} disabled={setWebhook.isPending}>
                {setWebhook.isPending ? "Saving…" : data?.configured ? "Update" : "Save"}
              </Button>
              {data?.configured && (
                <Button variant="outline" onClick={handleDelete} disabled={deleteWebhook.isPending}>
                  Remove
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
