import { useState } from "react";
import {
  useListDiscoveries,
  getListDiscoveriesQueryKey,
  useRunDiscovery,
  useUpdateDiscovery,
  useGetMe,
  type Discovery,
} from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import {
  Radar,
  Check,
  X,
  Search,
  Globe,
  MousePointerClick,
  Eye,
  Activity,
  ExternalLink,
  Clock,
} from "lucide-react";
import { SiGooglesearchconsole, SiCloudflare } from "react-icons/si";
import { format, parseISO } from "date-fns";
import { Link } from "wouter";
import { websitePath } from "@/lib/websiteSlug";

type DiscoveryStatus = "new" | "reviewed" | "dismissed" | "merged";

const STATUS_FILTER: Array<DiscoveryStatus | "all"> = ["new", "reviewed", "dismissed", "merged", "all"];

const STATUS_BADGE: Record<DiscoveryStatus, string> = {
  new: "bg-blue-500/15 text-blue-500 border-blue-500/25",
  reviewed: "bg-emerald-500/15 text-emerald-600 border-emerald-500/25",
  dismissed: "bg-muted text-muted-foreground border-border",
  merged: "bg-purple-500/15 text-purple-500 border-purple-500/25",
};

const DATA_STATUS_COLOR: Record<string, string> = {
  synced: "text-emerald-500",
  new: "text-amber-500",
  error: "text-destructive",
  pending: "text-muted-foreground",
};

function SourceIcon({ source }: { source: string }) {
  switch (source) {
    case "google":
    case "google_search_console":
      return <SiGooglesearchconsole className="h-4 w-4 text-[#4285F4]" />;
    case "cloudflare":
      return <SiCloudflare className="h-4 w-4 text-[#F38020]" />;
    default:
      return <Globe className="h-4 w-4 text-muted-foreground" />;
  }
}

function sourceName(source: string) {
  if (source === "google" || source === "google_search_console") return "Google Search Console";
  if (source === "cloudflare") return "Cloudflare";
  return source.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function HealthDot({ score }: { score: number | null | undefined }) {
  if (score == null) return null;
  const color =
    score >= 75 ? "bg-emerald-500" : score >= 50 ? "bg-amber-500" : "bg-destructive";
  return (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block h-2 w-2 rounded-full ${color}`} />
      <span className="font-semibold">{score}</span>
    </span>
  );
}

function DiscoveryCard({
  discovery,
  onAction,
  actionPending,
}: {
  discovery: Discovery;
  onAction: (id: number, status: "reviewed" | "dismissed") => void;
  actionPending: boolean;
}) {
  const { asset } = discovery;
  const isNew = discovery.status === "new";

  return (
    <Card className="transition-all hover:bg-muted/10">
      <CardContent className="p-0">
        <div className="flex flex-col lg:flex-row">
          {/* Left — discovery identity */}
          <div className="flex-1 p-5 border-b lg:border-b-0 lg:border-r">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-background border rounded-md shrink-0 mt-0.5">
                <SourceIcon source={discovery.source} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <h3 className="text-base font-bold truncate">{discovery.domain}</h3>
                  <Badge
                    variant="outline"
                    className={`capitalize text-xs ${STATUS_BADGE[discovery.status as DiscoveryStatus] ?? ""}`}
                  >
                    {discovery.status}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex items-center gap-1">
                    <SourceIcon source={discovery.source} />
                    {sourceName(discovery.source)}
                  </span>
                  <span>•</span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {format(parseISO(discovery.discoveredAt), "MMM d, yyyy")}
                  </span>
                </div>
                {discovery.message && (
                  <p className="text-xs text-muted-foreground mt-2 truncate">{discovery.message}</p>
                )}
              </div>
            </div>
          </div>

          {/* Right — per-asset metrics */}
          <div className="flex-1 p-5">
            {asset ? (
              <div className="space-y-3">
                {/* Asset name + status */}
                <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Activity className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="text-sm font-medium truncate">{asset.displayName}</span>
                  </div>
                  <span
                    className={`text-xs font-medium capitalize ${DATA_STATUS_COLOR[asset.dataStatus] ?? "text-muted-foreground"}`}
                  >
                    {asset.dataStatus === "synced"
                      ? "Synced"
                      : asset.dataStatus === "new"
                        ? "Not yet synced"
                        : asset.dataStatus}
                  </span>
                </div>

                {/* Metrics row */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-0.5">
                    <div className="text-xs text-muted-foreground flex items-center gap-1">
                      <Activity className="h-3 w-3" /> Health
                    </div>
                    <div className="text-sm font-semibold">
                      <HealthDot score={asset.healthScore} />
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs text-muted-foreground flex items-center gap-1">
                      <MousePointerClick className="h-3 w-3" /> Clicks 7d
                    </div>
                    <div className="text-sm font-semibold">
                      {(asset.clicks7d ?? 0) > 0 ? (asset.clicks7d ?? 0).toLocaleString() : "—"}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs text-muted-foreground flex items-center gap-1">
                      <Eye className="h-3 w-3" /> Impr. 7d
                    </div>
                    <div className="text-sm font-semibold">
                      {(asset.impressions7d ?? 0) > 0
                        ? (asset.impressions7d ?? 0).toLocaleString()
                        : "—"}
                    </div>
                  </div>
                </div>

                {/* Tags */}
                {asset.tags && asset.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {asset.tags.slice(0, 3).map((tag) => (
                      <Badge key={tag} variant="secondary" className="text-xs px-1.5 py-0">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}

                {/* Link to asset */}
                <Link href={websitePath(asset.id, discovery.domain)}>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs -ml-1">
                    <ExternalLink className="h-3 w-3 mr-1" />
                    View asset
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="flex h-full items-center text-sm text-muted-foreground gap-2">
                <Search className="h-4 w-4 shrink-0" />
                No asset record linked yet
              </div>
            )}
          </div>

          {/* Action column */}
          {isNew && (
            <div className="flex lg:flex-col justify-end items-center gap-2 p-4 lg:border-l border-t lg:border-t-0 shrink-0">
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => onAction(discovery.id, "dismissed")}
                disabled={actionPending}
              >
                <X className="h-4 w-4 lg:mr-0 mr-2" />
                <span className="lg:hidden">Dismiss</span>
              </Button>
              <Button
                size="sm"
                onClick={() => onAction(discovery.id, "reviewed")}
                disabled={actionPending}
              >
                <Check className="h-4 w-4 lg:mr-0 mr-2" />
                <span className="lg:hidden">Mark Reviewed</span>
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

const FILTER_LABELS: Record<string, string> = {
  new: "New",
  reviewed: "Reviewed",
  dismissed: "Dismissed",
  merged: "Merged",
  all: "All",
};

export default function Discoveries() {
  const { data: discoveries, isLoading } = useListDiscoveries();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const queryClient = useQueryClient();
  const runDiscovery = useRunDiscovery();
  const updateDiscovery = useUpdateDiscovery();

  const [filter, setFilter] = useState<DiscoveryStatus | "all">("new");

  const handleRunScan = () => {
    runDiscovery.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListDiscoveriesQueryKey() });
      },
    });
  };

  const handleAction = (id: number, status: "reviewed" | "dismissed") => {
    updateDiscovery.mutate(
      { discoveryId: id, data: { status } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListDiscoveriesQueryKey() });
        },
      },
    );
  };

  const counts: Record<string, number> = { all: discoveries?.length ?? 0 };
  for (const d of discoveries ?? []) {
    counts[d.status] = (counts[d.status] ?? 0) + 1;
  }

  const filtered =
    filter === "all" ? (discoveries ?? []) : (discoveries ?? []).filter((d) => d.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Discoveries</h1>
          <p className="text-muted-foreground mt-2">
            New digital properties found across your connected platforms.
          </p>
        </div>
        {isAdmin && (
          <Button onClick={handleRunScan} disabled={runDiscovery.isPending}>
            <Radar className={`h-4 w-4 mr-2 ${runDiscovery.isPending ? "animate-spin" : ""}`} />
            {runDiscovery.isPending ? "Scanning…" : "Run Scan"}
          </Button>
        )}
      </div>

      {/* Scan result message */}
      {runDiscovery.isSuccess && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 text-sm text-emerald-600">
            {(runDiscovery.data as { message?: string })?.message ?? "Scan complete."}
          </CardContent>
        </Card>
      )}

      {/* Filter tabs */}
      <div className="flex gap-2 flex-wrap">
        {STATUS_FILTER.map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {FILTER_LABELS[f]}
            {counts[f] != null && counts[f] > 0 && (
              <span className="ml-1.5 text-xs opacity-70">({counts[f]})</span>
            )}
          </Button>
        ))}
      </div>

      {/* List */}
      <div className="grid gap-3">
        {isLoading ? (
          Array(4)
            .fill(0)
            .map((_, i) => <Skeleton key={i} className="h-36 w-full" />)
        ) : filtered.length === 0 ? (
          <Card className="flex flex-col items-center justify-center py-16 text-center bg-muted/20 border-dashed">
            <div className="p-4 bg-muted rounded-full mb-4">
              <Search className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-medium">
              No {filter !== "all" ? filter : ""} discoveries
            </h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              {filter === "new"
                ? "All caught up. Run a scan to check connected platforms for untracked properties."
                : "Nothing here yet."}
            </p>
            {isAdmin && filter === "new" && (
              <Button className="mt-4" onClick={handleRunScan} disabled={runDiscovery.isPending}>
                <Radar className="h-4 w-4 mr-2" />
                Run Scan
              </Button>
            )}
          </Card>
        ) : (
          filtered.map((d) => (
            <DiscoveryCard
              key={d.id}
              discovery={d}
              onAction={handleAction}
              actionPending={updateDiscovery.isPending}
            />
          ))
        )}
      </div>
    </div>
  );
}
