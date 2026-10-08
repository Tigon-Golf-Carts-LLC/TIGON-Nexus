import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  useGetLocalReputation,
  getGetLocalReputationQueryKey,
  useListReviews,
  getListReviewsQueryKey,
  useDraftReviewResponse,
  useApproveReviewResponse,
  useRunReviewsIngestion,
  useGetMe,
  type GbpLocationSummary,
  type Review,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import {
  Star,
  RefreshCw,
  Download,
  ExternalLink,
  Sparkles,
  CheckCircle2,
  MessageSquare,
  ShieldCheck,
  Phone,
  MapPin,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { format, parseISO } from "date-fns";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { websitePath } from "@/lib/websiteSlug";

type Period = "7d" | "30d" | "90d" | "all";
type StatusFilter = "all" | "unanswered" | "answered" | "negative";

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center" aria-label={`${rating} stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${
            i <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"
          }`}
        />
      ))}
    </span>
  );
}

function statusBadge(status: string) {
  if (status === "posted") {
    return (
      <Badge variant="outline" className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30 text-xs">
        Responded
      </Badge>
    );
  }
  if (status === "draft") {
    return (
      <Badge variant="outline" className="bg-amber-500/15 text-amber-500 border-amber-500/30 text-xs">
        Draft ready
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-muted text-muted-foreground border-border text-xs">
      Needs response
    </Badge>
  );
}

function ReviewRow({
  review,
  period,
  statusFilter,
  isAdmin,
}: {
  review: Review;
  period: Period;
  statusFilter: StatusFilter;
  isAdmin: boolean;
}) {
  const queryClient = useQueryClient();
  const draft = useDraftReviewResponse();
  const approve = useApproveReviewResponse();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(review.draftText ?? "");

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: getListReviewsQueryKey() });
    queryClient.invalidateQueries({
      queryKey: getGetLocalReputationQueryKey({ period }),
    });
  };

  const handleDraft = () => {
    draft.mutate(
      { id: review.id },
      {
        onSuccess: (res) => {
          setText(res.draftText);
          setEditing(true);
          invalidate();
        },
      },
    );
  };

  const handleApprove = () => {
    approve.mutate(
      { id: review.id, data: { editedText: text } },
      {
        onSuccess: () => {
          setEditing(false);
          invalidate();
        },
      },
    );
  };

  const posted = review.responseStatus === "posted";
  const hasDraft = review.draftText != null && !posted;

  return (
    <div className="border border-border rounded-lg p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Stars rating={review.rating} />
            <span className="font-medium text-sm">{review.authorName}</span>
            {statusBadge(review.responseStatus)}
          </div>
          <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
            <span>{review.locationName}</span>
            {review.domain && (
              <span className="text-muted-foreground/60">· {review.domain}</span>
            )}
            <span className="text-muted-foreground/60">
              · {format(parseISO(review.reviewedAt), "MMM d, yyyy")}
            </span>
          </div>
        </div>
      </div>

      <p className="text-sm text-foreground/90">{review.text}</p>

      {posted && review.draftText && (
        <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 p-3">
          <div className="text-xs font-medium text-emerald-500 flex items-center gap-1 mb-1">
            <CheckCircle2 className="h-3.5 w-3.5" /> Posted response
            {review.responsePostedAt && (
              <span className="text-muted-foreground font-normal">
                · {format(parseISO(review.responsePostedAt), "MMM d")}
              </span>
            )}
          </div>
          <p className="text-sm text-foreground/80">{review.draftText}</p>
        </div>
      )}

      {!posted && (editing || hasDraft) && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground flex items-center gap-1">
            <Sparkles className="h-3.5 w-3.5 text-primary" /> AI-drafted response — review before posting
          </div>
          {editing ? (
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              className="text-sm"
            />
          ) : (
            <div className="rounded-md bg-muted/50 border border-border p-3 text-sm text-foreground/80">
              {review.draftText}
            </div>
          )}
        </div>
      )}

      {!posted && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleDraft}
            disabled={draft.isPending}
          >
            <Sparkles className={`h-3.5 w-3.5 mr-1.5 ${draft.isPending ? "animate-pulse" : ""}`} />
            {review.draftText ? "Redraft with AI" : "Draft with AI"}
          </Button>
          {(editing || hasDraft) && !editing && (
            <Button size="sm" variant="ghost" onClick={() => { setText(review.draftText ?? ""); setEditing(true); }}>
              Edit
            </Button>
          )}
          {(editing || hasDraft) && (
            <Button
              size="sm"
              onClick={handleApprove}
              disabled={approve.isPending || !text.trim()}
            >
              <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
              Approve &amp; Post
            </Button>
          )}
          {!review.draftText && (
            <span className="text-xs text-muted-foreground">
              Responses are never auto-posted — draft, review, then approve.
            </span>
          )}
        </div>
      )}
      {/* statusFilter & isAdmin reserved for future per-row gating */}
      <span className="hidden">{statusFilter}{String(isAdmin)}</span>
    </div>
  );
}

export default function LocalReputation() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const [period, setPeriod] = useState<Period>("90d");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const { data, isLoading } = useGetLocalReputation({ period });
  const reviewsParams = {
    period,
    ...(statusFilter !== "all" ? { status: statusFilter } : {}),
  };
  const { data: reviewsData, isLoading: reviewsLoading } = useListReviews(reviewsParams);
  const runIngestion = useRunReviewsIngestion();

  const handleRun = () => {
    runIngestion.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetLocalReputationQueryKey({ period }) });
        queryClient.invalidateQueries({ queryKey: getListReviewsQueryKey() });
      },
    });
  };

  const trend = useMemo(
    () => (data?.ratingTrend ?? []).map((t) => ({ ...t, label: t.date })),
    [data?.ratingTrend],
  );

  const handleExport = () => {
    const downloaded = exportToCsv("local-reputation", data?.locations ?? [], [
      { header: "Location", accessor: (r: GbpLocationSummary) => r.locationName },
      { header: "City", accessor: (r: GbpLocationSummary) => `${r.city}, ${r.state}` },
      { header: "Website", accessor: (r: GbpLocationSummary) => r.domain ?? "" },
      { header: "Avg Rating", accessor: (r: GbpLocationSummary) => r.avgRating },
      { header: "Reviews", accessor: (r: GbpLocationSummary) => r.reviewCount },
      { header: "Velocity 30d", accessor: (r: GbpLocationSummary) => r.velocity30d },
      { header: "Unanswered", accessor: (r: GbpLocationSummary) => r.unanswered },
      { header: "Response Rate %", accessor: (r: GbpLocationSummary) => r.responseRate },
      { header: "Search Views", accessor: (r: GbpLocationSummary) => r.searchViews },
      { header: "Map Views", accessor: (r: GbpLocationSummary) => r.mapViews },
      { header: "Direction Requests", accessor: (r: GbpLocationSummary) => r.directionRequests },
      { header: "Calls", accessor: (r: GbpLocationSummary) => r.calls },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No locations to export.", variant: "destructive" });
    }
  };

  const reviews = reviewsData?.reviews ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Star className="h-7 w-7" /> Reviews &amp; Local Reputation
          </h1>
          <p className="text-muted-foreground mt-2">
            Monitor Google Business Profile ratings, local-search performance, and respond to reviews
            with AI-drafted, human-approved replies.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
            <SelectTrigger className="w-[120px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">Last 7d</SelectItem>
              <SelectItem value="30d">Last 30d</SelectItem>
              <SelectItem value="90d">Last 90d</SelectItem>
              <SelectItem value="all">All time</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={handleExport} disabled={!data?.locations?.length}>
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </Button>
          {isAdmin && (
            <Button onClick={handleRun} disabled={runIngestion.isPending}>
              <RefreshCw className={`h-4 w-4 mr-2 ${runIngestion.isPending ? "animate-spin" : ""}`} />
              Run Ingestion
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-[140px] w-full" />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Star className="h-3 w-3" /> Avg Rating
              </div>
              <div className="text-2xl font-bold">{(data?.totals.avgRating ?? 0).toFixed(2)}</div>
              <div className="text-xs text-muted-foreground mt-1">
                {(data?.totals.reviewCount ?? 0).toLocaleString()} reviews
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <MessageSquare className="h-3 w-3" /> Response Rate
              </div>
              <div className="text-2xl font-bold">{data?.totals.responseRate ?? 0}%</div>
              <div className="text-xs text-muted-foreground mt-1">
                {(data?.totals.unanswered ?? 0).toLocaleString()} unanswered
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider">Negative (≤3★)</div>
              <div className="text-2xl font-bold">{(data?.totals.negative ?? 0).toLocaleString()}</div>
              <div className="text-xs text-muted-foreground mt-1">in selected period</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Phone className="h-3 w-3" /> Local Actions
              </div>
              <div className="text-2xl font-bold">
                {((data?.totals.directionRequests ?? 0) + (data?.totals.calls ?? 0)).toLocaleString()}
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                {(data?.totals.searchViews ?? 0).toLocaleString()} search views
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rating Trend (weekly average)</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[260px] w-full" />
          ) : trend.length ? (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickFormatter={(v: string) => format(parseISO(v), "MMM d")}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    minTickGap={24}
                  />
                  <YAxis
                    domain={[1, 5]}
                    ticks={[1, 2, 3, 4, 5]}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                    labelFormatter={(v: string) => format(parseISO(v), "MMM d, yyyy")}
                    formatter={(val: number, name: string) =>
                      name === "avgRating"
                        ? [val.toFixed(2), "Avg rating"]
                        : [val.toLocaleString(), "Reviews"]
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="avgRating"
                    stroke="hsl(38 92% 50%)"
                    fill="hsl(38 92% 50% / 0.15)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No reviews recorded yet.</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Locations</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-[220px] w-full" />
          ) : data?.locations?.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {data.locations.map((l: GbpLocationSummary) => (
                <div key={l.locationId} className="border border-border rounded-lg p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-sm">{l.locationName}</div>
                      <div className="text-xs text-muted-foreground flex items-center gap-1">
                        <MapPin className="h-3 w-3" /> {l.city}, {l.state}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold text-amber-400 flex items-center gap-1">
                        {l.avgRating.toFixed(2)} <Star className="h-4 w-4 fill-amber-400" />
                      </div>
                      <div className="text-xs text-muted-foreground">{l.reviewCount} reviews</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-sm font-semibold">{l.velocity30d}</div>
                      <div className="text-[10px] text-muted-foreground uppercase">New 30d</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{l.responseRate}%</div>
                      <div className="text-[10px] text-muted-foreground uppercase">Responded</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{l.unanswered}</div>
                      <div className="text-[10px] text-muted-foreground uppercase">Unanswered</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center border-t border-border pt-2">
                    <div>
                      <div className="text-sm font-semibold">{l.searchViews.toLocaleString()}</div>
                      <div className="text-[10px] text-muted-foreground uppercase">Search</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{l.directionRequests.toLocaleString()}</div>
                      <div className="text-[10px] text-muted-foreground uppercase">Directions</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{l.calls.toLocaleString()}</div>
                      <div className="text-[10px] text-muted-foreground uppercase">Calls</div>
                    </div>
                  </div>
                  {l.websiteId != null && l.domain && (
                    <Link
                      href={websitePath(l.websiteId, l.domain)}
                      className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                    >
                      {l.domain} <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No locations connected.</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Reviews</CardTitle>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
            <SelectTrigger className="w-full sm:w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All reviews</SelectItem>
              <SelectItem value="unanswered">Needs response</SelectItem>
              <SelectItem value="negative">Negative (≤3★)</SelectItem>
              <SelectItem value="answered">Responded</SelectItem>
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent>
          {reviewsLoading ? (
            <Skeleton className="h-[300px] w-full" />
          ) : reviews.length ? (
            <div className="space-y-3">
              {reviews.map((r: Review) => (
                <ReviewRow
                  key={r.id}
                  review={r}
                  period={period}
                  statusFilter={statusFilter}
                  isAdmin={isAdmin}
                />
              ))}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No reviews match this filter.</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
