import { useState } from "react";
import {
  useGetPortfolioSearchSurfaces,
  getGetPortfolioSearchSurfacesQueryKey,
  useGetMe,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchSurfacesPanel } from "@/components/SearchSurfacesPanel";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { Globe, Image, Sparkles, ShoppingBag, Video, RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

const SURFACE_LABEL: Record<string, string> = {
  web: "Web",
  image: "Image",
  ai_overview: "AI Overviews",
  shopping: "Shopping",
  video: "Video",
};

const SURFACE_ICON = [
  { key: "web", label: "Web", icon: Globe },
  { key: "image", label: "Image", icon: Image },
  { key: "ai_overview", label: "AI Overviews", icon: Sparkles },
  { key: "shopping", label: "Shopping", icon: ShoppingBag },
  { key: "video", label: "Video", icon: Video },
];

const BAR_COLORS: Record<string, string> = {
  Web: "hsl(184 100% 40%)",
  Image: "hsl(217 91% 60%)",
  "AI Overviews": "hsl(271 81% 56%)",
  Shopping: "hsl(142 71% 45%)",
  Video: "hsl(38 92% 50%)",
};

export default function SearchSurfaces() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const { data, isLoading } = useGetPortfolioSearchSurfaces({
    query: { queryKey: getGetPortfolioSearchSurfacesQueryKey() },
  });

  const [syncing, setSyncing] = useState(false);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/admin/search-surfaces/sync", { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      const result = (await res.json()) as { sitesUpdated: number };
      toast({ title: "Sync complete", description: `${result.sitesUpdated} sites updated.` });
      await queryClient.invalidateQueries({ queryKey: getGetPortfolioSearchSurfacesQueryKey() });
    } catch (err) {
      toast({ title: "Sync failed", description: String(err), variant: "destructive" });
    } finally {
      setSyncing(false);
    }
  };

  const surfaces = data?.surfaces ?? [];

  const chartData = surfaces
    .filter((s) => s.surface !== "ai_overview")
    .map((s) => ({
      surface: SURFACE_LABEL[s.surface] ?? s.surface,
      clicks: s.clicks7d,
      impressions: s.impressions7d,
    }));

  const byKey = new Map(surfaces.map((s) => [s.surface, s]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Search Surfaces</h1>
          <p className="text-muted-foreground mt-2">
            Portfolio-wide visibility across every Google search surface — web, image, AI Overviews, shopping, and video.
          </p>
        </div>
        {isAdmin && (
          <Button variant="outline" onClick={handleSync} disabled={syncing}>
            <RefreshCw className={`h-4 w-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing…" : "Sync Surfaces"}
          </Button>
        )}
      </div>

      {isLoading ? (
        <>
          <Skeleton className="h-[120px] w-full" />
          <Skeleton className="h-[400px] w-full" />
        </>
      ) : (
        <>
          {/* Summary tiles */}
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-5">
            {SURFACE_ICON.map(({ key, label, icon: Icon }) => {
              const s = byKey.get(key as (typeof surfaces)[number]["surface"]);
              return (
                <Card key={key}>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{label}</CardTitle>
                    <Icon className="h-4 w-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    {key === "ai_overview" ? (
                      <>
                        <div className="text-2xl font-bold">
                          {s?.presencePct != null ? `${s.presencePct.toFixed(0)}%` : "—"}
                        </div>
                        <p className="text-xs text-muted-foreground">AI Overview presence</p>
                      </>
                    ) : (
                      <>
                        <div className="text-2xl font-bold">{s ? s.clicks7d.toLocaleString() : "—"}</div>
                        <p className="text-xs text-muted-foreground">
                          {s ? `${s.impressions7d.toLocaleString()} impressions` : "No data"}
                        </p>
                      </>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Clicks by surface chart */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Clicks by Surface (7d)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[280px] w-full">
                  {chartData.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                        <XAxis
                          dataKey="surface"
                          stroke="hsl(var(--muted-foreground))"
                          fontSize={12}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "hsl(var(--card))",
                            borderColor: "hsl(var(--border))",
                            color: "hsl(var(--foreground))",
                            borderRadius: 6,
                            fontSize: 12,
                          }}
                          cursor={{ fill: "hsl(var(--muted) / 0.3)" }}
                          formatter={(v: number, name: string) => [v.toLocaleString(), name]}
                        />
                        <Bar
                          dataKey="clicks"
                          name="Clicks"
                          radius={[4, 4, 0, 0]}
                          fill="hsl(184 100% 40%)"
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
                      No search-surface data available.{" "}
                      {isAdmin && (
                        <button onClick={handleSync} className="ml-1 underline hover:no-underline">
                          Sync now
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Impressions by Surface (7d)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[280px] w-full">
                  {chartData.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                        <XAxis
                          dataKey="surface"
                          stroke="hsl(var(--muted-foreground))"
                          fontSize={12}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "hsl(var(--card))",
                            borderColor: "hsl(var(--border))",
                            color: "hsl(var(--foreground))",
                            borderRadius: 6,
                            fontSize: 12,
                          }}
                          cursor={{ fill: "hsl(var(--muted) / 0.3)" }}
                          formatter={(v: number, name: string) => [v.toLocaleString(), name]}
                        />
                        <Bar
                          dataKey="impressions"
                          name="Impressions"
                          radius={[4, 4, 0, 0]}
                          fill="hsl(217 91% 60%)"
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
                      No data yet.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Per-surface detail tabs */}
          <SearchSurfacesPanel
            surfaces={surfaces}
            title="Surface Detail"
            description="Portfolio totals for clicks/impressions and averaged position & change per surface (7d)."
          />
        </>
      )}
    </div>
  );
}
