import { useEffect, useState } from "react";
import {
  useGetUtmSettings,
  useSetUtmSettings,
  getGetUtmSettingsQueryKey,
  useGetMe,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { Link2, Save } from "lucide-react";

const PLATFORMS = [
  { id: "meta", label: "Meta" },
  { id: "x", label: "X" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "youtube", label: "YouTube" },
];

export default function UtmSettings() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const { data: settings, isLoading } = useGetUtmSettings();
  const save = useSetUtmSettings();

  const [medium, setMedium] = useState("");
  const [defaultCampaign, setDefaultCampaign] = useState("");
  const [sourceMap, setSourceMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (settings) {
      setMedium(settings.medium);
      setDefaultCampaign(settings.defaultCampaign);
      setSourceMap({ ...settings.sourceMap });
    }
  }, [settings]);

  function handleSave() {
    save.mutate(
      {
        data: {
          medium: medium.trim(),
          defaultCampaign: defaultCampaign.trim(),
          sourceMap,
        },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetUtmSettingsQueryKey() });
          toast({ title: "UTM settings saved" });
        },
        onError: () => toast({ title: "Save failed", variant: "destructive" }),
      },
    );
  }

  return (
    <div className="p-6 space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Link2 className="h-6 w-6 text-primary" /> UTM Settings
        </h1>
        <p className="text-sm text-muted-foreground">
          Global naming conventions used to auto-tag scheduled post links. The post ID is
          always appended as <code className="text-xs">utm_content</code> for attribution.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Naming convention</CardTitle>
          <CardDescription>
            <code className="text-xs">utm_source</code> is derived per platform below;{" "}
            <code className="text-xs">utm_medium</code> and the default{" "}
            <code className="text-xs">utm_campaign</code> apply to every tagged link.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Medium</Label>
                  <Input
                    value={medium}
                    disabled={!isAdmin}
                    onChange={(e) => setMedium(e.target.value)}
                    placeholder="social"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Default campaign</Label>
                  <Input
                    value={defaultCampaign}
                    disabled={!isAdmin}
                    onChange={(e) => setDefaultCampaign(e.target.value)}
                    placeholder="organic_social"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Source per platform (utm_source)</Label>
                <div className="grid gap-3 sm:grid-cols-2">
                  {PLATFORMS.map((p) => (
                    <div key={p.id} className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">{p.label}</Label>
                      <Input
                        value={sourceMap[p.id] ?? ""}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setSourceMap((m) => ({ ...m, [p.id]: e.target.value }))
                        }
                        placeholder={p.id}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {isAdmin ? (
                <Button onClick={handleSave} disabled={save.isPending}>
                  <Save className="h-4 w-4 mr-1" />
                  {save.isPending ? "Saving…" : "Save settings"}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Only admins can edit UTM settings.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
