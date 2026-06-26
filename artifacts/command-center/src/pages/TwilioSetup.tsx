import {
  useGetTwilioStatus,
  getGetTwilioStatusQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import {
  PhoneCall,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Phone,
  AlertCircle,
} from "lucide-react";

export default function TwilioSetup() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data, isLoading, isFetching } = useGetTwilioStatus({
    query: { queryKey: getGetTwilioStatusQueryKey() },
  });

  const handleTest = async () => {
    await queryClient.invalidateQueries({ queryKey: getGetTwilioStatusQueryKey() });
    toast({ title: "Connection refreshed", description: "Twilio status reloaded." });
  };

  const connected = data?.connected ?? false;
  const configured = data?.configured ?? false;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
          <PhoneCall className="h-7 w-7" /> Twilio Call Tracking
        </h1>
        <p className="mt-2 text-muted-foreground">
          Connect Twilio to track inbound and outbound calls for your digital
          assets. Assign a phone number to each asset to see call analytics.
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Connection Status</CardTitle>
            <CardDescription>
              Twilio is provided through the Replit integration — no API keys
              required.
            </CardDescription>
          </div>
          <Button variant="secondary" onClick={handleTest} disabled={isFetching}>
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            Test Connection
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant={configured ? "default" : "secondary"}>
                  {configured ? "Integration Configured" : "Not Configured"}
                </Badge>
                {connected ? (
                  <span className="flex items-center gap-1.5 text-sm text-emerald-500">
                    <CheckCircle2 className="h-4 w-4" /> Connected
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-sm text-destructive">
                    <XCircle className="h-4 w-4" /> Not connected
                  </span>
                )}
                {data?.accountFriendlyName && (
                  <span className="text-sm text-muted-foreground">
                    Account: {data.accountFriendlyName}
                  </span>
                )}
              </div>

              {!connected && (
                <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {data?.error ??
                      "Twilio is not connected. Add the Twilio integration to this Repl, then select Test Connection."}
                  </span>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Account Phone Numbers</CardTitle>
          <CardDescription>
            Numbers owned by the connected Twilio account. Assign these to assets
            from each asset's detail page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : data?.numbers && data.numbers.length > 0 ? (
            <ul className="divide-y rounded-md border">
              {data.numbers.map((n) => (
                <li key={n.sid} className="flex items-center gap-3 px-4 py-3">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <div className="font-medium">{n.phoneNumber}</div>
                    {n.friendlyName && (
                      <div className="text-xs text-muted-foreground">{n.friendlyName}</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {connected
                ? "No phone numbers on this account yet. Buy a number from an asset's detail page."
                : "Connect Twilio to view account phone numbers."}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
