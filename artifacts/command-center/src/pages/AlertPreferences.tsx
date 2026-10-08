import { useEffect, useState } from "react";
import {
  useGetAlertPreferences,
  getGetAlertPreferencesQueryKey,
  useUpdateAlertPreferences,
  type AlertPreferences as Prefs,
  type AlertPreferencesInputMinSeverity,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { BellRing } from "lucide-react";

const SEVERITY_OPTIONS: AlertPreferencesInputMinSeverity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

const MUTABLE_TYPES: { value: string; label: string }[] = [
  { value: "anomaly_clicks", label: "Clicks anomaly" },
  { value: "anomaly_impressions", label: "Impressions anomaly" },
  { value: "anomaly_sessions", label: "Sessions anomaly" },
  { value: "traffic_drop", label: "Traffic drop" },
  { value: "index_drop", label: "Index drop" },
  { value: "manual_action", label: "Manual action" },
  { value: "security_issue", label: "Security issue" },
  { value: "merchant_disapproval", label: "Merchant disapproval" },
  { value: "connection_broken", label: "Connection broken" },
  { value: "post_failed", label: "Post failed" },
  { value: "uptime_down", label: "Uptime down" },
  { value: "ssl_expiring", label: "SSL expiring" },
  { value: "ingestion_stalled", label: "Ingestion stalled" },
];

export default function AlertPreferences() {
  const { data, isLoading } = useGetAlertPreferences({
    query: { queryKey: getGetAlertPreferencesQueryKey() },
  });
  const update = useUpdateAlertPreferences();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [form, setForm] = useState<Prefs | null>(null);

  useEffect(() => {
    if (data && !form) setForm(data);
  }, [data, form]);

  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const toggleMuted = (type: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const muted = prev.mutedTypes.includes(type)
        ? prev.mutedTypes.filter((t) => t !== type)
        : [...prev.mutedTypes, type];
      return { ...prev, mutedTypes: muted };
    });
  };

  const handleSave = () => {
    if (!form) return;
    update.mutate(
      { data: form },
      {
        onSuccess: () => {
          toast({ title: "Preferences saved" });
          queryClient.invalidateQueries({ queryKey: getGetAlertPreferencesQueryKey() });
        },
        onError: (err: any) =>
          toast({ title: "Failed to save", description: err.message, variant: "destructive" }),
      },
    );
  };

  if (isLoading || !form) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
          <BellRing className="h-7 w-7" /> Alert Preferences
        </h1>
        <p className="text-muted-foreground mt-2">
          Choose how and when you are notified. Email and Slack deliveries are simulated in this environment.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Delivery channels</CardTitle>
          <CardDescription>Where alerts that meet your threshold are delivered.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {[
            { key: "channelInApp" as const, label: "In-app notifications", desc: "Show alerts in the notification bell." },
            { key: "channelEmail" as const, label: "Email (simulated)", desc: "Record an email delivery per alert." },
            { key: "channelSlack" as const, label: "Slack (simulated)", desc: "Record a Slack delivery (requires admin webhook)." },
          ].map((ch) => (
            <div key={ch.key} className="flex flex-wrap items-center justify-between gap-y-2 rounded-md border p-4">
              <div>
                <Label className="font-medium">{ch.label}</Label>
                <p className="text-sm text-muted-foreground">{ch.desc}</p>
              </div>
              <Switch checked={form[ch.key]} onCheckedChange={(v) => set(ch.key, v)} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Thresholds</CardTitle>
          <CardDescription>Filter the volume of alerts you receive.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-y-2 rounded-md border p-4">
            <div>
              <Label className="font-medium">Minimum severity</Label>
              <p className="text-sm text-muted-foreground">Only deliver alerts at or above this severity.</p>
            </div>
            <Select
              value={form.minSeverity}
              onValueChange={(v) => set("minSeverity", v as Prefs["minSeverity"])}
            >
              <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SEVERITY_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-y-2 rounded-md border p-4">
            <div>
              <Label className="font-medium">Starred sites only</Label>
              <p className="text-sm text-muted-foreground">Only deliver alerts for starred websites.</p>
            </div>
            <Switch
              checked={form.starredSitesOnly}
              onCheckedChange={(v) => set("starredSitesOnly", v)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Muted alert types</CardTitle>
          <CardDescription>Click a type to mute it. Muted types are never delivered.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {MUTABLE_TYPES.map((t) => {
              const muted = form.mutedTypes.includes(t.value);
              return (
                <button key={t.value} type="button" onClick={() => toggleMuted(t.value)}>
                  <Badge
                    variant="outline"
                    className={
                      muted
                        ? "bg-muted text-muted-foreground line-through"
                        : "bg-primary/10 text-primary border-primary/30"
                    }
                  >
                    {t.label}
                  </Badge>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save preferences"}
        </Button>
      </div>
    </div>
  );
}
