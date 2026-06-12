import {
  useGetPortfolioSearchSurfaces,
  getGetPortfolioSearchSurfacesQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchSurfacesPanel } from "@/components/SearchSurfacesPanel";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { Globe, Image, Sparkles, ShoppingBag, Video } from "lucide-react";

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

export default function SearchSurfaces() {
  const { data, isLoading } = useGetPortfolioSearchSurfaces({
    query: { queryKey: getGetPortfolioSearchSurfacesQueryKey() },
  });

  const surfaces = data?.surfaces ?? [];

  const chartData = surfaces.map((s) => ({
    surface: SURFACE_LABEL[s.surface] ?? s.surface,
    clicks: s.clicks7d,
    impressions: s.impressions7d,
  }));

  const byKey = new Map(surfaces.map((s) => [s.surface, s]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Search Surfaces</h1>
        <p className="text-muted-foreground mt-2">
          Portfolio-wide visibility across every Google search surface — web, image, AI Overviews, shopping, and video.
        </p>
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
              const s = byKey.get(key as typeof surfaces[number]["surface"]);
              return (
                <Card key={key}>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{label}</CardTitle>
                    <Icon className="h-4 w-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{s ? s.clicks7d.toLocaleString() : "—"}</div>
                    <p className="text-xs text-muted-foreground">
                      {s ? `${s.impressions7d.toLocaleString()} impressions` : "No data"}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Clicks by surface chart */}
          <Card>
            <CardHeader>
              <CardTitle>Clicks by Surface (7d)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[320px] w-full">
                {chartData.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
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
                        }}
                        cursor={{ fill: "hsl(var(--muted) / 0.3)" }}
                      />
                      <Bar dataKey="clicks" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name="Clicks" />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-muted-foreground">
                    No search-surface data available.
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Per-surface detail (averaged across the portfolio) */}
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
