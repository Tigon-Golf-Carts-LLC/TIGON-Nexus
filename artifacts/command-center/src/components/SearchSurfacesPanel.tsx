import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowUpRight, ArrowDownRight, Globe, Image, Sparkles, ShoppingBag, Video } from "lucide-react";
import type { SearchSurfaceMetric } from "@workspace/api-client-react";

const SURFACE_META: Record<
  string,
  { label: string; icon: typeof Globe; blurb: string }
> = {
  web: { label: "Web", icon: Globe, blurb: "Classic blue-link web search results." },
  image: { label: "Image", icon: Image, blurb: "Google Images results and visual search." },
  ai_overview: { label: "AI Overviews", icon: Sparkles, blurb: "Presence in Google's AI Overview answers." },
  shopping: { label: "Shopping", icon: ShoppingBag, blurb: "Product listings in the Shopping tab." },
  video: { label: "Video", icon: Video, blurb: "Video carousels and the Video search tab." },
};

const SURFACE_ORDER = ["web", "image", "ai_overview", "shopping", "video"] as const;

function ChangeBadge({ value }: { value: number }) {
  const rounded = Math.round(value * 10) / 10;
  if (rounded > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-500 text-sm font-medium">
        <ArrowUpRight className="h-4 w-4" /> +{rounded}%
      </span>
    );
  }
  if (rounded < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-destructive text-sm font-medium">
        <ArrowDownRight className="h-4 w-4" /> {rounded}%
      </span>
    );
  }
  return <span className="text-sm text-muted-foreground">0%</span>;
}

interface SearchSurfacesPanelProps {
  surfaces: SearchSurfaceMetric[];
  title?: string;
  description?: string;
}

export function SearchSurfacesPanel({
  surfaces,
  title = "Search Surfaces",
  description = "Performance across each surface where you can appear in search.",
}: SearchSurfacesPanelProps) {
  const ordered = [...surfaces].sort(
    (a, b) =>
      SURFACE_ORDER.indexOf(a.surface as (typeof SURFACE_ORDER)[number]) -
      SURFACE_ORDER.indexOf(b.surface as (typeof SURFACE_ORDER)[number]),
  );

  if (ordered.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground text-center py-6">
            No search-surface data available.
          </div>
        </CardContent>
      </Card>
    );
  }

  const defaultTab = ordered[0].surface;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue={defaultTab}>
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto">
            {ordered.map((s) => {
              const meta = SURFACE_META[s.surface] ?? {
                label: s.surface,
                icon: Globe,
                blurb: "",
              };
              const Icon = meta.icon;
              return (
                <TabsTrigger key={s.surface} value={s.surface} className="flex items-center gap-1.5 py-2">
                  <Icon className="h-4 w-4" />
                  <span className="hidden sm:inline">{meta.label}</span>
                </TabsTrigger>
              );
            })}
          </TabsList>

          {ordered.map((s) => {
            const meta = SURFACE_META[s.surface] ?? {
              label: s.surface,
              icon: Globe,
              blurb: "",
            };
            return (
              <TabsContent key={s.surface} value={s.surface} className="mt-4">
                <p className="text-sm text-muted-foreground mb-4">{meta.blurb}</p>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-1 p-4 bg-muted/20 rounded-lg border">
                    <div className="text-xs text-muted-foreground uppercase tracking-wider">Clicks (7d)</div>
                    <div className="text-2xl font-bold">{s.clicks7d.toLocaleString()}</div>
                    <ChangeBadge value={s.clicksChange} />
                  </div>
                  <div className="space-y-1 p-4 bg-muted/20 rounded-lg border">
                    <div className="text-xs text-muted-foreground uppercase tracking-wider">Impressions (7d)</div>
                    <div className="text-2xl font-bold">{s.impressions7d.toLocaleString()}</div>
                  </div>
                  <div className="space-y-1 p-4 bg-muted/20 rounded-lg border">
                    <div className="text-xs text-muted-foreground uppercase tracking-wider">CTR</div>
                    <div className="text-2xl font-bold">{s.ctr.toFixed(2)}%</div>
                  </div>
                  <div className="space-y-1 p-4 bg-muted/20 rounded-lg border">
                    <div className="text-xs text-muted-foreground uppercase tracking-wider">
                      {s.surface === "ai_overview" && s.presencePct != null ? "Presence" : "Avg Position"}
                    </div>
                    <div className="text-2xl font-bold">
                      {s.surface === "ai_overview" && s.presencePct != null
                        ? `${s.presencePct.toFixed(0)}%`
                        : s.avgPosition.toFixed(1)}
                    </div>
                  </div>
                </div>
              </TabsContent>
            );
          })}
        </Tabs>
      </CardContent>
    </Card>
  );
}
