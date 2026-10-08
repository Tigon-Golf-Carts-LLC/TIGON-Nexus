import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  useListWebsites,
  getListWebsitesQueryKey,
  useRunDiscovery,
  useDeleteWebsite,
  useGetMe,
  useListAssetReviews,
  getListAssetReviewsQueryKey,
  useMarkAssetReviewed,
  useClearAssetReview,
  useMarkAssetsReviewedBulk,
  useTriggerSync,
  useGetSyncStatus,
  getGetSyncStatusQueryKey,
  type Website,
} from "@workspace/api-client-react";
import { gscHealth, HealthCell } from "@/components/HealthCell";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Tooltip as UiTooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Search,
  Download,
  HelpCircle,
  ArrowUp,
  ArrowDown,
  Globe,
  Layers,
  MousePointerClick,
  Eye,
  Activity,
  ShieldCheck,
  Radar,
  RefreshCw,
  Trash2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { format } from "date-fns";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from "recharts";
import { exportToCsv } from "@/lib/exportCsv";
import { lastFullSyncCompletedAt, unmatchedAfterFullSync } from "@/lib/assetSyncHint";
import { useToast } from "@/hooks/use-toast";
import { websitePath } from "@/lib/websiteSlug";

type SortKey =
  | "domain"
  | "clicks"
  | "impressions"
  | "sessions"
  | "gscHealth"
  | "lastSynced"
  | "status"
  | "pos"
  | "tags";

// Columns the API cannot order by — these are sorted client-side over the
// loaded page of results (the server returns its default order for them).
const CLIENT_SORT_KEYS = new Set<SortKey>(["gscHealth", "status", "pos", "tags"]);

const BAR_COLORS = [
  "hsl(184 100% 40%)",
  "hsl(199 89% 48%)",
  "hsl(212 95% 68%)",
  "hsl(160 84% 39%)",
  "hsl(43 96% 56%)",
  "hsl(280 65% 60%)",
];

const STATUS_OPTIONS = ["all", "synced", "syncing", "pending", "new", "error"] as const;

function weightedAvgPosition(items: Website[]): number | null {
  let num = 0;
  let den = 0;
  for (const w of items) {
    const imp = w.impressions7d ?? 0;
    const pos = Number(w.avgPosition7d ?? 0);
    if (imp > 0 && pos > 0) {
      num += pos * imp;
      den += imp;
    }
  }
  return den > 0 ? num / den : null;
}

/**
 * Compute honest "underperformance" reasons for a single asset. Every reason is
 * derived from real metrics — if a site has no data, it is flagged as such
 * rather than scored against fabricated numbers.
 */
function underperformReasons(w: Website): string[] {
  const reasons: string[] = [];
  const ctr = Number(w.ctr7d ?? 0);
  const pos = Number(w.avgPosition7d ?? 0);
  const imp = w.impressions7d ?? 0;
  const clicks = w.clicks7d ?? 0;
  const change = Number(w.clicksChange ?? 0);
  const health = w.healthScore ?? 0;

  if (change <= -20) {
    reasons.push(`Clicks down ${Math.abs(Math.round(change))}% vs prior 7d`);
  }
  if (imp > 100 && ctr < 0.02) {
    reasons.push(`Low CTR ${(ctr * 100).toFixed(1)}% on ${imp.toLocaleString()} impressions`);
  }
  if (pos > 15 && imp > 0) {
    reasons.push(`Weak avg position ${pos.toFixed(1)} (beyond page 1)`);
  }
  if (health > 0 && health < 50) {
    reasons.push(`Low health score ${health}`);
  }
  if (w.dataStatus === "synced" && clicks === 0 && imp === 0) {
    reasons.push("Synced but no search traffic");
  }
  if (w.dataStatus === "error") {
    reasons.push("Last sync failed");
  }
  return reasons;
}

export default function DigitalAssets() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_OPTIONS)[number]>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  // Independent controls for the Underperforming Assets card so it can be
  // searched / filtered / exported on its own, separately from the Assets table.
  const [upSearch, setUpSearch] = useState("");
  const [upStatusFilter, setUpStatusFilter] = useState<(typeof STATUS_OPTIONS)[number]>("all");
  const [upTagFilter, setUpTagFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortKey>("clicks");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Website | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  // Some columns (computed GSC health, status, position, tags) cannot be ordered
  // by the server, so they are sorted client-side; for those we let the server
  // return its default order. The explicit checks keep the literal union the
  // API expects (ListWebsitesSortBy).
  const serverSortBy =
    sortBy === "domain" ||
    sortBy === "clicks" ||
    sortBy === "impressions" ||
    sortBy === "sessions" ||
    sortBy === "lastSynced"
      ? sortBy
      : undefined;

  // Rows with an in-flight single-site sync: websiteId → its sync job id.
  const [syncingRows, setSyncingRows] = useState<Map<number, number>>(new Map());

  const { data: websites = [], isLoading } = useListWebsites(
    {
      search: search || undefined,
      sortBy: serverSortBy,
      sortDir,
    },
    // While any per-row sync is running, refresh the table so status chips and
    // metrics flip over as soon as the fresh data lands.
    {
      query: {
        queryKey: getListWebsitesQueryKey({
          search: search || undefined,
          sortBy: serverSortBy,
          sortDir,
        }),
        refetchInterval: syncingRows.size > 0 ? 5000 : undefined,
      },
    },
  );

  // Sync jobs serve two purposes: resolving pending per-row syncs from their
  // job's real outcome (completed vs failed), and explaining why an asset is
  // still "new" after a finished sync. Always fetch; only poll while a
  // per-row sync is pending.
  const { data: syncJobs = [] } = useGetSyncStatus({
    query: {
      queryKey: getGetSyncStatusQueryKey(),
      refetchInterval: syncingRows.size > 0 ? 5000 : undefined,
    },
  });

  // Latest SUCCESSFUL full-portfolio sync (source "all"). Only that run pulls
  // every wired connected source, so only it is evidence that a still-"new"
  // asset matched no Search Console / Analytics / Cloudflare property.
  const fullSyncCompletedAt = useMemo(
    () => lastFullSyncCompletedAt(syncJobs),
    [syncJobs],
  );

  const runDiscovery = useRunDiscovery();
  const triggerSync = useTriggerSync();
  const deleteWebsite = useDeleteWebsite();

  const { data: assetReviews = [] } = useListAssetReviews();
  const markReviewed = useMarkAssetReviewed();
  const clearReview = useClearAssetReview();
  const markReviewedBulk = useMarkAssetsReviewedBulk();

  const reviewMap = useMemo(() => {
    const m = new Map<number, (typeof assetReviews)[number]>();
    for (const r of assetReviews) m.set(r.websiteId, r);
    return m;
  }, [assetReviews]);

  const invalidateReviews = () =>
    queryClient.invalidateQueries({ queryKey: getListAssetReviewsQueryKey() });

  const handleToggleReview = (websiteId: number, reviewed: boolean) => {
    if (reviewed) {
      clearReview.mutate(
        { websiteId },
        {
          onSuccess: () => {
            invalidateReviews();
            toast({ title: "Review cleared" });
          },
          onError: (err: any) =>
            toast({ title: "Failed", description: err.message, variant: "destructive" }),
        },
      );
    } else {
      markReviewed.mutate(
        { data: { websiteId } },
        {
          onSuccess: () => {
            invalidateReviews();
            toast({ title: "Marked reviewed & fixed" });
          },
          onError: (err: any) =>
            toast({ title: "Failed", description: err.message, variant: "destructive" }),
        },
      );
    }
  };

  const handleMarkAllReviewed = () => {
    const ids = underperformers.map((u) => u.site.id).filter((id) => !reviewMap.has(id));
    if (ids.length === 0) {
      toast({ title: "Everything here is already reviewed" });
      return;
    }
    markReviewedBulk.mutate(
      { data: { websiteIds: ids } },
      {
        onSuccess: () => {
          invalidateReviews();
          toast({ title: `Marked ${ids.length} asset(s) reviewed & fixed` });
        },
        onError: (err: any) =>
          toast({ title: "Failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const invalidateAssets = () => {
    queryClient.invalidateQueries({ queryKey: getListWebsitesQueryKey() });
    queryClient.invalidateQueries({
      queryKey: getListWebsitesQueryKey({ search: search || undefined, sortBy: serverSortBy, sortDir }),
    });
  };

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const w of websites) for (const t of w.tags ?? []) set.add(t);
    return Array.from(set).sort();
  }, [websites]);

  const filtered = useMemo(() => {
    return websites.filter((w) => {
      if (statusFilter !== "all" && w.dataStatus !== statusFilter) return false;
      if (tagFilter !== "all" && !(w.tags ?? []).includes(tagFilter)) return false;
      return true;
    });
  }, [websites, statusFilter, tagFilter]);

  // Rows for the Assets table. Server order is preserved for server-sortable
  // columns; the computed "GSC Health" column is sorted client-side (no-data
  // rows always sink to the bottom regardless of direction).
  const tableRows = useMemo(() => {
    if (!CLIENT_SORT_KEYS.has(sortBy)) return filtered;
    const dir = sortDir === "asc" ? 1 : -1;
    const numeric = (a: number | null, b: number | null) => {
      if (a == null && b == null) return 0;
      if (a == null) return 1; // no-data rows always sink to the bottom
      if (b == null) return -1;
      return (a - b) * dir;
    };
    const text = (a: string, b: string) => {
      if (!a && !b) return 0;
      if (!a) return 1;
      if (!b) return -1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) * dir;
    };
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "gscHealth":
          return numeric(gscHealth(a), gscHealth(b));
        case "pos": {
          const ap = a.avgPosition7d != null ? Number(a.avgPosition7d) : null;
          const bp = b.avgPosition7d != null ? Number(b.avgPosition7d) : null;
          return numeric(ap && ap > 0 ? ap : null, bp && bp > 0 ? bp : null);
        }
        case "status":
          return text(a.dataStatus ?? "", b.dataStatus ?? "");
        case "tags":
          return text((a.tags ?? []).join(", "), (b.tags ?? []).join(", "));
        default:
          return 0;
      }
    });
  }, [filtered, sortBy, sortDir]);

  // Selection is derived from the full loaded set (not `filtered`) so manual
  // selections persist even when the user changes status/tag/search filters.
  const selected = useMemo(
    () => websites.filter((w) => selectedIds.has(w.id)),
    [websites, selectedIds],
  );

  // The collective scope: explicit selection if any, otherwise the whole filtered set.
  const scope = selected.length > 0 ? selected : filtered;
  const scopeIsSelection = selected.length > 0;
  const scopeEmpty = scope.length === 0;

  const agg = useMemo(() => {
    const clicks = scope.reduce((s, w) => s + (w.clicks7d ?? 0), 0);
    const impressions = scope.reduce((s, w) => s + (w.impressions7d ?? 0), 0);
    const sessions = scope.reduce((s, w) => s + (w.sessions7d ?? 0), 0);
    const cfRequests = scope.reduce((s, w) => s + (w.cfRequests7d ?? 0), 0);
    const cfThreats = scope.reduce((s, w) => s + (w.cfThreatsBlocked7d ?? 0), 0);
    // Average GSC health over ONLY the sites that actually have a Search Console
    // signal — never fabricate a score for sites with no data.
    const gscScores = scope.map((w) => gscHealth(w)).filter((s): s is number => s != null);
    const avgGscHealth =
      gscScores.length > 0 ? gscScores.reduce((s, n) => s + n, 0) / gscScores.length : null;
    const avgPos = weightedAvgPosition(scope);
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
    const hasSessions = scope.some((w) => w.sessions7d != null);
    const hasCf = scope.some((w) => w.cfRequests7d != null);
    return { clicks, impressions, sessions, cfRequests, cfThreats, avgGscHealth, gscCount: gscScores.length, avgPos, ctr, hasSessions, hasCf };
  }, [scope]);

  const topByClicks = useMemo(() => {
    return [...scope]
      .sort((a, b) => (b.clicks7d ?? 0) - (a.clicks7d ?? 0))
      .slice(0, 20)
      .map((w) => ({ domain: w.domain, clicks: w.clicks7d ?? 0 }));
  }, [scope]);

  // The Underperforming Assets card has its OWN search / status / tag controls
  // (independent of the Assets table) so it can be drilled into and exported on
  // its own. `upFiltered` is the working set before the underperformance test.
  const upFiltered = useMemo(() => {
    const q = upSearch.trim().toLowerCase();
    return websites.filter((w) => {
      if (upStatusFilter !== "all" && w.dataStatus !== upStatusFilter) return false;
      if (upTagFilter !== "all" && !(w.tags ?? []).includes(upTagFilter)) return false;
      if (q && !w.domain.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [websites, upStatusFilter, upTagFilter, upSearch]);

  const underperformers = useMemo(() => {
    return upFiltered
      .map((w) => ({ site: w, reasons: underperformReasons(w) }))
      .filter((x) => x.reasons.length > 0)
      .sort((a, b) => {
        if (b.reasons.length !== a.reasons.length) return b.reasons.length - a.reasons.length;
        return Number(a.site.clicksChange ?? 0) - Number(b.site.clicksChange ?? 0);
      });
  }, [upFiltered]);

  const handleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      const textColumns: SortKey[] = ["domain", "tags", "status"];
      setSortDir(textColumns.includes(key) ? "asc" : "desc");
    }
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((w) => selectedIds.has(w.id));

  const toggleAll = () => {
    setSelectedIds((prev) => {
      if (filtered.every((w) => prev.has(w.id))) {
        const next = new Set(prev);
        for (const w of filtered) next.delete(w.id);
        return next;
      }
      const next = new Set(prev);
      for (const w of filtered) next.add(w.id);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  // Resolve pending per-row syncs from their job's real outcome.
  useEffect(() => {
    if (syncingRows.size === 0) return;
    const done: Array<{ websiteId: number; failed: boolean; error: string | null }> = [];
    for (const [websiteId, jobId] of syncingRows) {
      const job = syncJobs.find((j) => j.id === jobId);
      if (!job || (job.status !== "completed" && job.status !== "failed")) continue;
      done.push({ websiteId, failed: job.status === "failed", error: job.errorMessage ?? null });
    }
    if (done.length === 0) return;
    setSyncingRows((prev) => {
      const next = new Map(prev);
      for (const d of done) next.delete(d.websiteId);
      return next;
    });
    invalidateAssets();
    for (const d of done) {
      const domain = websites.find((w) => w.id === d.websiteId)?.domain ?? "site";
      if (d.failed) {
        toast({
          title: `Sync failed for ${domain}`,
          description: d.error ?? "See the Sync Status page for details.",
          variant: "destructive",
        });
      } else {
        toast({ title: `${domain} synced`, description: "Fresh data has arrived for this asset." });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncJobs, syncingRows]);

  const handleSyncOne = (site: Website) => {
    triggerSync.mutate(
      { data: { source: "all", websiteId: site.id } },
      {
        onSuccess: (job) => {
          setSyncingRows((prev) => new Map(prev).set(site.id, job.id));
          toast({
            title: `Syncing ${site.domain}`,
            description:
              "Pulling fresh Search Console, Analytics, and Cloudflare data for just this asset.",
          });
        },
        onError: (err: unknown) => {
          toast({
            title: "Could not start sync",
            description: err instanceof Error ? err.message : "Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleSyncAll = () => {
    triggerSync.mutate(
      { data: { source: "all" } },
      {
        onSuccess: () => {
          // Refresh statuses periodically-ish: an immediate invalidate picks up
          // any fast updates; the rest arrive as the user revisits/refetches.
          setTimeout(() => invalidateAssets(), 30_000);
          toast({
            title: "Sync started",
            description:
              "Pulling fresh data from Search Console, Analytics, and Cloudflare for every asset. Statuses will flip to \"synced\" as each site's data arrives — check back in a few minutes.",
          });
        },
        onError: (err: unknown) => {
          toast({
            title: "Could not start sync",
            description: err instanceof Error ? err.message : "Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleDiscover = () => {
    runDiscovery.mutate(undefined, {
      onSuccess: (result) => {
        invalidateAssets();
        queryClient.invalidateQueries();
        toast({
          title: "Discovery scan complete",
          description: result?.message ?? "Scanned connected accounts for new domains.",
        });
      },
      onError: (err: unknown) => {
        toast({
          title: "Discovery failed",
          description: err instanceof Error ? err.message : "Could not scan connected accounts.",
          variant: "destructive",
        });
      },
    });
  };

  const confirmDeleteOne = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      await deleteWebsite.mutateAsync({ websiteId: target.id });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(target.id);
        return next;
      });
      invalidateAssets();
      toast({ title: "Asset deleted", description: `Removed "${target.domain}".` });
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof Error ? err.message : "Could not delete asset.",
        variant: "destructive",
      });
    } finally {
      setDeleteTarget(null);
    }
  };

  const confirmDeleteBulk = async () => {
    const targets = [...selected];
    let ok = 0;
    let failed = 0;
    for (const t of targets) {
      try {
        await deleteWebsite.mutateAsync({ websiteId: t.id });
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    clearSelection();
    invalidateAssets();
    setBulkDeleteOpen(false);
    toast({
      title: failed === 0 ? "Assets deleted" : "Some deletions failed",
      description: `${ok} removed${failed ? `, ${failed} failed` : ""}.`,
      variant: failed === 0 ? undefined : "destructive",
    });
  };

  const isDeleting = deleteWebsite.isPending;

  const SortHeader = ({ label, sortKey }: { label: string; sortKey: SortKey }) => (
    <button
      type="button"
      onClick={() => handleSort(sortKey)}
      className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
    >
      {label}
      {sortBy === sortKey && (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">TIGON Digital Assets</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Every connected domain in one place. Sort, filter, and group your assets — analyze each
            individually or as a collective, and remove anything outside your portfolio.
          </p>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleSyncAll}
              disabled={triggerSync.isPending}
            >
              {triggerSync.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4 mr-2" />
              )}
              Sync all
            </Button>
            <Button onClick={handleDiscover} disabled={runDiscovery.isPending}>
              {runDiscovery.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Radar className="h-4 w-4 mr-2" />
              )}
              Discover from accounts
            </Button>
          </div>
        )}
      </div>

      {/* Collective scope banner */}
      <Card className="border-primary/20 bg-primary/5">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-md bg-primary/15">
              <Layers className="h-5 w-5 text-primary" />
            </div>
            <div>
              <CardTitle className="text-base">
                {scopeIsSelection
                  ? `Selected Group — ${scope.length} asset${scope.length === 1 ? "" : "s"}`
                  : tagFilter !== "all"
                    ? `Group "${tagFilter}" — ${scope.length} asset${scope.length === 1 ? "" : "s"}`
                    : `All Digital Assets — ${scope.length} asset${scope.length === 1 ? "" : "s"}`}
              </CardTitle>
              <CardDescription>
                {scopeIsSelection
                  ? "Aggregated across your manual selection."
                  : "Aggregated across the entire filtered portfolio. Select rows below to analyze a subset."}
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && selectedIds.size > 0 && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDeleteOpen(true)}
                disabled={isDeleting}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Delete {selected.length}
              </Button>
            )}
            {selectedIds.size > 0 && (
              <Button variant="outline" size="sm" onClick={clearSelection}>
                Clear selection
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {/* Aggregate KPI tiles */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          icon={<Globe className="h-4 w-4 text-muted-foreground" />}
          label="Assets in scope"
          value={isLoading ? null : scope.length.toLocaleString()}
        />
        <KpiTile
          icon={<MousePointerClick className="h-4 w-4 text-muted-foreground" />}
          label="Total Clicks (7d)"
          value={isLoading ? null : scopeEmpty ? "—" : agg.clicks.toLocaleString()}
          sub={scopeEmpty ? undefined : `${agg.ctr.toFixed(2)}% CTR`}
        />
        <KpiTile
          icon={<Eye className="h-4 w-4 text-muted-foreground" />}
          label="Total Impressions (7d)"
          value={isLoading ? null : scopeEmpty ? "—" : agg.impressions.toLocaleString()}
          sub={
            scopeEmpty
              ? undefined
              : agg.avgPos != null
                ? `Avg pos ${agg.avgPos.toFixed(1)}`
                : "No position data"
          }
        />
        <KpiTile
          icon={<Activity className="h-4 w-4 text-muted-foreground" />}
          label="Total Sessions (7d)"
          value={isLoading ? null : scopeEmpty || !agg.hasSessions ? "—" : agg.sessions.toLocaleString()}
          sub={scopeEmpty ? undefined : agg.hasSessions ? "GA4 connected" : "No GA4 data"}
        />
      </div>

      {/* Secondary aggregate row */}
      <div className="grid gap-4 md:grid-cols-3">
        <KpiTile
          icon={<Activity className="h-4 w-4 text-muted-foreground" />}
          label="Avg GSC Health"
          value={
            isLoading
              ? null
              : agg.avgGscHealth == null
                ? "—"
                : Math.round(agg.avgGscHealth).toString()
          }
          sub={
            scopeEmpty
              ? undefined
              : agg.avgGscHealth == null
                ? "No Search Console data"
                : `${agg.gscCount} of ${scope.length} with data`
          }
        />
        <KpiTile
          icon={<ShieldCheck className="h-4 w-4 text-muted-foreground" />}
          label="Cloudflare Requests (7d)"
          value={isLoading ? null : scopeEmpty || !agg.hasCf ? "—" : agg.cfRequests.toLocaleString()}
          sub={scopeEmpty || agg.hasCf ? undefined : "No Cloudflare data"}
        />
        <KpiTile
          icon={<ShieldCheck className="h-4 w-4 text-muted-foreground" />}
          label="Threats Blocked (7d)"
          value={isLoading ? null : scopeEmpty || !agg.hasCf ? "—" : agg.cfThreats.toLocaleString()}
          sub={scopeEmpty || agg.hasCf ? undefined : "No Cloudflare data"}
        />
      </div>

      {/* Top assets by clicks within scope */}
      <Card>
        <CardHeader>
          <CardTitle>Top 20 Assets by Clicks (in scope)</CardTitle>
          <CardDescription>The 20 highest-traffic domains within the current group, ranked by clicks (7d).</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : topByClicks.length === 0 || topByClicks.every((d) => d.clicks === 0) ? (
            <div className="h-[520px] flex items-center justify-center text-sm text-muted-foreground">
              No click data yet. Connect Google Search Console and run a sync.
            </div>
          ) : (
            <div className="h-[520px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topByClicks} layout="vertical" margin={{ left: 24, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border" />
                  <XAxis type="number" className="text-xs" stroke="currentColor" />
                  <YAxis
                    type="category"
                    dataKey="domain"
                    width={160}
                    interval={0}
                    className="text-xs"
                    stroke="currentColor"
                  />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: "0.375rem",
                      fontSize: "0.75rem",
                    }}
                  />
                  <Bar dataKey="clicks" radius={[0, 4, 4, 0]}>
                    {topByClicks.map((_, i) => (
                      <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Underperforming assets drill-down */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                <CardTitle>Underperforming Assets</CardTitle>
              </div>
              <CardDescription className="mt-1.5">
                Domains showing weak signals, with the specific reason why. Based on real GSC/health
                metrics only — sites with no data are flagged, never scored against fabricated
                numbers.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleMarkAllReviewed}
                disabled={
                  underperformers.length === 0 ||
                  markReviewedBulk.isPending ||
                  underperformers.every((u) => reviewMap.has(u.site.id))
                }
              >
                <CheckCircle2 className="h-4 w-4 mr-2" />
                Mark all reviewed
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const downloaded = exportToCsv("underperforming-assets", underperformers, [
                    { header: "Domain", accessor: (u) => u.site.domain },
                    { header: "Status", accessor: (u) => u.site.dataStatus },
                    { header: "Tags", accessor: (u) => (u.site.tags ?? []).join("; ") },
                    { header: "GSC Health", accessor: (u) => gscHealth(u.site) ?? "" },
                    {
                      header: "CF Threats Blocked (7d)",
                      accessor: (u) => u.site.cfThreatsBlocked7d ?? "",
                    },
                    { header: "CF Requests (7d)", accessor: (u) => u.site.cfRequests7d ?? "" },
                    { header: "Clicks (7d)", accessor: (u) => u.site.clicks7d },
                    {
                      header: "Δ Clicks %",
                      accessor: (u) => Math.round(Number(u.site.clicksChange ?? 0)),
                    },
                    { header: "Why it's flagged", accessor: (u) => u.reasons.join("; ") },
                    {
                      header: "Reviewed by",
                      accessor: (u) => reviewMap.get(u.site.id)?.reviewedBy ?? "",
                    },
                    {
                      header: "Reviewed at",
                      accessor: (u) => {
                        const r = reviewMap.get(u.site.id);
                        return r ? format(new Date(r.reviewedAt), "yyyy-MM-dd HH:mm") : "";
                      },
                    },
                  ]);
                  if (!downloaded) {
                    toast({ title: "Nothing to export", description: "No underperforming assets to download.", variant: "destructive" });
                  }
                }}
                disabled={underperformers.length === 0}
              >
                <Download className="h-4 w-4 mr-2" />
                Export group
              </Button>
              <Select
                value={upStatusFilter}
                onValueChange={(v) => setUpStatusFilter(v as typeof upStatusFilter)}
              >
                <SelectTrigger className="h-9 w-full sm:w-[140px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s === "all" ? "All statuses" : s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={upTagFilter} onValueChange={setUpTagFilter}>
                <SelectTrigger className="h-9 w-full sm:w-[160px]">
                  <SelectValue placeholder="All tags" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tags</SelectItem>
                  {allTags.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search domains..."
                  value={upSearch}
                  onChange={(e) => setUpSearch(e.target.value)}
                  className="pl-8 h-9 w-full sm:w-[200px]"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : underperformers.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {upFiltered.length === 0
                ? "No assets match the current filters."
                : "No underperforming assets in this group. Everything looks healthy."}
            </div>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Domain</TableHead>
                    <TableHead className="text-right">Health</TableHead>
                    <TableHead className="text-right">Clicks (7d)</TableHead>
                    <TableHead className="text-right">Δ Clicks</TableHead>
                    <TableHead>Why it's flagged</TableHead>
                    <TableHead>Reviewed &amp; fixed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {underperformers.map(({ site, reasons }) => {
                    const change = Number(site.clicksChange ?? 0);
                    return (
                      <TableRow key={site.id}>
                        <TableCell className="font-medium">
                          <Link href={websitePath(site.id, site.domain)} className="hover:underline">
                            {site.domain}
                          </Link>
                          <Link href={`/geo?websiteId=${site.id}`} className="ml-2 rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary hover:bg-primary/10" title="Run GEO audit">GEO</Link>
                        </TableCell>
                        <TableCell className="text-right">
                          <HealthCell site={site} />
                        </TableCell>
                        <TableCell className="text-right">
                          {site.clicks7d?.toLocaleString() ?? 0}
                        </TableCell>
                        <TableCell
                          className={`text-right ${change < 0 ? "text-destructive" : change > 0 ? "text-emerald-600" : ""}`}
                        >
                          {change > 0 ? "+" : ""}
                          {Math.round(change)}%
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {reasons.map((r) => (
                              <Badge
                                key={r}
                                variant="outline"
                                className="text-xs border-amber-500/40 text-amber-700 dark:text-amber-400"
                              >
                                {r}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          {(() => {
                            const review = reviewMap.get(site.id);
                            return (
                              <div className="flex items-start gap-2">
                                <Checkbox
                                  checked={!!review}
                                  disabled={markReviewed.isPending || clearReview.isPending}
                                  onCheckedChange={() =>
                                    handleToggleReview(site.id, !!review)
                                  }
                                  aria-label={`Mark ${site.domain} reviewed and fixed`}
                                  className="mt-0.5"
                                />
                                {review ? (
                                  <div className="text-xs leading-tight text-muted-foreground">
                                    <div className="font-medium text-emerald-600 dark:text-emerald-400">
                                      {review.reviewedBy ?? "Reviewed"}
                                    </div>
                                    <div>
                                      {format(new Date(review.reviewedAt), "MMM d, yyyy")}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    Not reviewed
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Assets table with grouping controls */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle>Assets</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const downloaded = exportToCsv(
                    scopeIsSelection ? "digital-assets-selection" : "digital-assets",
                    scope,
                    [
                      { header: "Domain", accessor: (w) => w.domain },
                      { header: "Status", accessor: (w) => w.dataStatus },
                      { header: "Tags", accessor: (w) => (w.tags ?? []).join("; ") },
                      { header: "GSC Health", accessor: (w) => gscHealth(w) ?? "" },
                      {
                        header: "CF Threats Blocked (7d)",
                        accessor: (w) => w.cfThreatsBlocked7d ?? "",
                      },
                      { header: "CF Requests (7d)", accessor: (w) => w.cfRequests7d ?? "" },
                      { header: "Clicks (7d)", accessor: (w) => w.clicks7d },
                      { header: "Impressions (7d)", accessor: (w) => w.impressions7d },
                      { header: "Sessions (7d)", accessor: (w) => w.sessions7d ?? "" },
                      { header: "Avg Position (7d)", accessor: (w) => w.avgPosition7d },
                    ],
                  );
                  if (!downloaded) {
                    toast({ title: "Nothing to export", description: "No assets match the current filters.", variant: "destructive" });
                  }
                }}
                disabled={scope.length === 0}
              >
                <Download className="h-4 w-4 mr-2" />
                Export {scopeIsSelection ? "selection" : "group"}
              </Button>
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger className="h-9 w-full sm:w-[140px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s === "all" ? "All statuses" : s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger className="h-9 w-full sm:w-[160px]">
                  <SelectValue placeholder="Group by tag" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tags</SelectItem>
                  {allTags.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search domains..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-9 w-full sm:w-[200px]"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[40px]">
                    <Checkbox
                      checked={allFilteredSelected}
                      onCheckedChange={toggleAll}
                      aria-label="Select all"
                      disabled={filtered.length === 0}
                    />
                  </TableHead>
                  <TableHead><SortHeader label="Domain" sortKey="domain" /></TableHead>
                  <TableHead><SortHeader label="Tags" sortKey="tags" /></TableHead>
                  <TableHead><SortHeader label="Status" sortKey="status" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Health" sortKey="gscHealth" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Clicks (7d)" sortKey="clicks" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Impressions" sortKey="impressions" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Sessions" sortKey="sessions" /></TableHead>
                  <TableHead className="text-right"><SortHeader label="Pos" sortKey="pos" /></TableHead>
                  {isAdmin && <TableHead className="w-[48px]" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={isAdmin ? 10 : 9} className="text-center py-8">
                      <Skeleton className="h-8 w-full sm:w-[200px] mx-auto" />
                    </TableCell>
                  </TableRow>
                ) : filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={isAdmin ? 10 : 9} className="text-center py-8 text-muted-foreground">
                      No assets match the current filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  tableRows.map((site) => (
                    <TableRow key={site.id} data-state={selectedIds.has(site.id) ? "selected" : undefined}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(site.id)}
                          onCheckedChange={() => toggleOne(site.id)}
                          aria-label={`Select ${site.domain}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">
                        <Link href={websitePath(site.id, site.domain)} className="hover:underline">
                          {site.domain}
                        </Link>
                        <Link href={`/geo?websiteId=${site.id}`} className="ml-2 rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary hover:bg-primary/10" title="Run GEO audit">GEO</Link>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {(site.tags ?? []).length === 0 ? (
                            <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            (site.tags ?? []).map((t) => (
                              <Badge key={t} variant="outline" className="text-xs">
                                {t}
                              </Badge>
                            ))
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {syncingRows.has(site.id) ? (
                          <Badge variant="secondary" className="gap-1">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            syncing
                          </Badge>
                        ) : unmatchedAfterFullSync(site, fullSyncCompletedAt) ? (
                          <UiTooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex items-center gap-1 cursor-help">
                                <Badge variant="secondary">{site.dataStatus}</Badge>
                                <HelpCircle className="h-3.5 w-3.5 text-muted-foreground" aria-label="Why is this still new?" />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[280px]">
                              A full sync completed after this asset was added, but none of
                              your connected data sources (Search Console, Analytics,
                              Cloudflare) returned data for {site.domain}. This usually means
                              the domain isn't registered as a property in Search Console —
                              add it there (or connect the account that owns it), then sync
                              again.
                            </TooltipContent>
                          </UiTooltip>
                        ) : (
                          <Badge variant={site.dataStatus === "synced" ? "default" : "secondary"}>
                            {site.dataStatus}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <HealthCell site={site} />
                      </TableCell>
                      <TableCell className="text-right">{site.clicks7d?.toLocaleString() ?? 0}</TableCell>
                      <TableCell className="text-right">{site.impressions7d?.toLocaleString() ?? 0}</TableCell>
                      <TableCell className="text-right">
                        {site.sessions7d != null ? site.sessions7d.toLocaleString() : "—"}
                      </TableCell>
                      <TableCell className="text-right">{site.avgPosition7d?.toFixed(1) ?? "-"}</TableCell>
                      {isAdmin && (
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => handleSyncOne(site)}
                              disabled={syncingRows.has(site.id) || triggerSync.isPending}
                              aria-label={`Sync ${site.domain}`}
                              title={`Sync ${site.domain}`}
                            >
                              {syncingRows.has(site.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <RefreshCw className="h-4 w-4" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => setDeleteTarget(site)}
                              aria-label={`Delete ${site.domain}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Single delete confirmation */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this asset?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <span className="font-medium">{deleteTarget?.domain}</span> and
              all of its stored metrics, queries, and history. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void confirmDeleteOne();
              }}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk delete confirmation */}
      <AlertDialog open={bulkDeleteOpen} onOpenChange={(o) => !o && setBulkDeleteOpen(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selected.length} asset{selected.length === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the selected domains and all of their stored data. This cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void confirmDeleteBulk();
              }}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Delete {selected.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function KpiTile({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  sub?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{label}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        {value === null ? (
          <Skeleton className="h-7 w-20" />
        ) : (
          <div className="text-2xl font-bold">{value}</div>
        )}
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}
