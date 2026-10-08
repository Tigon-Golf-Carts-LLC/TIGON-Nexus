import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  useGetWebsite,
  getGetWebsiteQueryKey,
  useGetSerpConfig,
  getGetSerpConfigQueryKey,
  useUpdateSerpConfig,
  useRunSerpTrackingForSite,
  useSearchPriorityKeywords,
  getSearchPriorityKeywordsQueryKey,
  listPriorityKeywords,
  getListPriorityKeywordsQueryKey,
  useListGlobalCompetitors,
  getListGlobalCompetitorsQueryKey,
  useAddCompetitorsFromDirectory,
  useAddPriorityKeyword,
  useBulkAddPriorityKeywords,
  useDeletePriorityKeyword,
  useListCompetitors,
  getListCompetitorsQueryKey,
  useAddCompetitor,
  useDeleteCompetitor,
  useGetShareOfVoice,
  getGetShareOfVoiceQueryKey,
  useGetCompetitorMovements,
  getGetCompetitorMovementsQueryKey,
  useGetSerpFeatures,
  getGetSerpFeaturesQueryKey,
  useGetKeywordRankings,
  getGetKeywordRankingsQueryKey,
  useGetSerpRecommendations,
  getGetSerpRecommendationsQueryKey,
  useGenerateSerpRecommendations,
  useCompleteRecommendationStep,
  useUncompleteRecommendationStep,
  useCrawlSitemap,
  useListSitemaps,
  getListSitemapsQueryKey,
  useAddSitemap,
  useDeleteSitemap,
  useCrawlSitemapEntry,
  useGetMe,
  useDeclineSerpRecommendation,
  useUpdateRecommendationUrl,
  useSetPageFocusKeyword,
  useGetSerpStrategyNotes,
  getGetSerpStrategyNotesQueryKey,
  useGetPageFocusKeywords,
  getGetPageFocusKeywordsQueryKey,
  useGetCompetitorRankedKeywords,
  getGetCompetitorRankedKeywordsQueryKey,
  useDiscoverCompetitorKeywords,
  useGetCompetitorStrategyNotes,
  getGetCompetitorStrategyNotesQueryKey,
  useUpsertCompetitorStrategyNotes,
  useListUsers,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  ArrowLeft,
  ArrowDownRight,
  Plus,
  Trash2,
  Target,
  Users,
  TrendingUp,
  Download,
  Sparkles,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  X,
  Link2,
  FileText,
  Copy,
  BrainCircuit,
  Swords,
  Search,
  Trophy,
  ShieldAlert,
  Compass,
  NotebookPen,
  Save,
  UserCheck,
  Upload,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { exportToCsv } from "@/lib/exportCsv";
import { useWebsiteRouteId, websitePath, assetFileName } from "@/lib/websiteSlug";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

const CHART_COLORS = [
  "hsl(var(--primary))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-5))",
  "hsl(var(--chart-4))",
];

const SOV_SECTIONS = [
  { id: "tracking-config", label: "Tracking Config" },
  { id: "priority-keywords", label: "Priority Keywords" },
  { id: "competitors", label: "Competitors" },
  { id: "share-of-voice", label: "Share of Voice" },
  { id: "competitor-movements", label: "Movements" },
  { id: "serp-features", label: "SERP Features" },
  { id: "keyword-rankings", label: "Keyword Rankings" },
  { id: "keyword-breakdown", label: "Keyword Breakdown" },
  { id: "ai-recommendations", label: "AI Recommendations" },
  { id: "strategy-notes", label: "Strategy Notes" },
] as const;

export default function ShareOfVoice() {
  const { id, isResolving: isResolvingAsset, notFound: assetNotFound } = useWebsiteRouteId();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: me } = useGetMe();
  const canEdit = me?.role === "admin" || me?.role === "analyst";

  const [period, setPeriod] = useState<"week" | "month">("week");
  const [newKeyword, setNewKeyword] = useState("");
  const [promoteValue, setPromoteValue] = useState("");
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [bulkImportText, setBulkImportText] = useState("");
  const [addingKeywords, setAddingKeywords] = useState<Set<string>>(new Set());
  const [activeSection, setActiveSection] = useState("tracking-config");

  useEffect(() => {
    const sectionIds = SOV_SECTIONS.map((s) => `sov-${s.id}`);
    const observers: IntersectionObserver[] = [];
    sectionIds.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const obs = new IntersectionObserver(
        ([entry]) => { if (entry.isIntersecting) setActiveSection(id.replace("sov-", "")); },
        { rootMargin: "-8% 0px -78% 0px" },
      );
      obs.observe(el);
      observers.push(obs);
    });
    return () => observers.forEach((o) => o.disconnect());
  }, []);
  const [newCompetitorDomain, setNewCompetitorDomain] = useState("");
  const [directoryStates, setDirectoryStates] = useState<Set<string>>(new Set());
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [newCompetitorLabel, setNewCompetitorLabel] = useState("");
  const [confirmScanOpen, setConfirmScanOpen] = useState(false);
  const [pendingSchedule, setPendingSchedule] = useState<
    "daily" | "weekly" | "monthly" | null
  >(null);
  const [sitemapUrl, setSitemapUrl] = useState("");
  const [sitemapDirty, setSitemapDirty] = useState(false);
  const [newSitemapUrl, setNewSitemapUrl] = useState("");
  const [newSitemapLabel, setNewSitemapLabel] = useState("");
  const [crawlingSitemapId, setCrawlingSitemapId] = useState<number | null>(null);
  const [dismissingRecId, setDismissingRecId] = useState<number | null>(null);
  const [dismissReason, setDismissReason] = useState("");
  const [changeUrlRecId, setChangeUrlRecId] = useState<number | null>(null);
  const [changeUrlValue, setChangeUrlValue] = useState("");
  const [changeUrlFocusKeyword, setChangeUrlFocusKeyword] = useState("");
  const [dismissedSteps, setDismissedSteps] = useState<Set<string>>(new Set());
  const [competitorTab, setCompetitorTab] = useState<string>("");
  const [competitorSearch, setCompetitorSearch] = useState("");
  const [discoverConfirmOpen, setDiscoverConfirmOpen] = useState(false);
  const [competitorView, setCompetitorView] = useState<"ranks_for" | "gaps" | "full_profile">(
    "gaps",
  );
  const [strategyDraftNotes, setStrategyDraftNotes] = useState<string>("");
  const [strategyDraftInstructions, setStrategyDraftInstructions] = useState<string>("");
  const [strategyDraftAssigneeId, setStrategyDraftAssigneeId] = useState<string>("none");

  const { data: detail } = useGetWebsite(id, {
    query: { enabled: !!id, queryKey: getGetWebsiteQueryKey(id) },
  });

  const { data: config, isLoading: isLoadingConfig } = useGetSerpConfig(id, {
    query: { enabled: !!id, queryKey: getGetSerpConfigQueryKey(id) },
  });

  // Priority Keywords list is server-paginated so sites tracking tens of
  // thousands of keywords never pull the whole list into the browser.
  const [kwPage, setKwPage] = useState(1);
  const [isExportingKeywords, setIsExportingKeywords] = useState(false);
  const [kwSearch, setKwSearch] = useState("");
  const [kwSort, setKwSort] = useState<"keyword-asc" | "keyword-desc" | "newest" | "oldest">("keyword-asc");
  const KW_PAGE_SIZE = 50;
  const kwParams = {
    websiteId: id,
    page: kwPage,
    pageSize: KW_PAGE_SIZE,
    ...(kwSearch.trim() ? { search: kwSearch.trim() } : {}),
    sortBy: (kwSort.startsWith("keyword") ? "keyword" : "createdAt") as "keyword" | "createdAt",
    sortDir: (kwSort === "keyword-desc" || kwSort === "newest" ? "desc" : "asc") as "asc" | "desc",
  };
  const { data: keywordPage, isFetching: isFetchingKeywords } = useSearchPriorityKeywords(kwParams, {
    query: {
      enabled: !!id,
      queryKey: getSearchPriorityKeywordsQueryKey(kwParams),
      placeholderData: (prev) => prev,
    },
  });
  const keywords = keywordPage?.keywords;
  const keywordTotal = keywordPage?.total ?? 0;
  const kwTotalPages = Math.max(1, Math.ceil(keywordTotal / KW_PAGE_SIZE));
  // Clamp the page when it falls out of range (e.g. deleting the only row on
  // the last page) so the card never strands on an empty page.
  useEffect(() => {
    if (keywordPage && kwPage > kwTotalPages) setKwPage(kwTotalPages);
  }, [keywordPage, kwPage, kwTotalPages]);

  // Global competitor directory — used to bulk-add competitors by state.
  const { data: globalCompetitors } = useListGlobalCompetitors({
    query: { queryKey: getListGlobalCompetitorsQueryKey() },
  });
  const addFromDirectory = useAddCompetitorsFromDirectory();
  // Group states case-insensitively (the API matches them that way too) so
  // "NJ" and "nj" collapse into one option with a combined count.
  const directoryStateOptions = Array.from(
    (globalCompetitors ?? []).reduce((map, c) => {
      const s = c.state?.trim();
      if (!s) return map;
      const key = s.toLowerCase();
      const entry = map.get(key);
      if (entry) entry.count += 1;
      else map.set(key, { state: s.toUpperCase(), count: 1 });
      return map;
    }, new Map<string, { state: string; count: number }>()),
  )
    .map(([, v]) => v)
    .sort((a, b) => a.state.localeCompare(b.state));

  const { data: competitors } = useListCompetitors(id, {
    query: { enabled: !!id, queryKey: getListCompetitorsQueryKey(id) },
  });

  const { data: sov, isLoading: isLoadingSov } = useGetShareOfVoice(id, {
    query: { enabled: !!id, queryKey: getGetShareOfVoiceQueryKey(id) },
  });

  const { data: movements } = useGetCompetitorMovements(id, period, {
    query: { enabled: !!id, queryKey: getGetCompetitorMovementsQueryKey(id, period) },
  });

  const { data: features } = useGetSerpFeatures(id, {
    query: { enabled: !!id, queryKey: getGetSerpFeaturesQueryKey(id) },
  });

  const { data: rankings, isLoading: isLoadingRankings } = useGetKeywordRankings(id, {
    query: { enabled: !!id, queryKey: getGetKeywordRankingsQueryKey(id) },
  });

  const { data: recommendations } = useGetSerpRecommendations(id, {
    query: { enabled: !!id, queryKey: getGetSerpRecommendationsQueryKey(id) },
  });

  const updateConfig = useUpdateSerpConfig();
  const runScan = useRunSerpTrackingForSite();
  const addKeyword = useAddPriorityKeyword();
  const bulkAddKeywords = useBulkAddPriorityKeywords();
  const deleteKeyword = useDeletePriorityKeyword();
  const addCompetitor = useAddCompetitor();
  const deleteCompetitor = useDeleteCompetitor();
  const generateReco = useGenerateSerpRecommendations();
  const completeStep = useCompleteRecommendationStep();
  const uncompleteStep = useUncompleteRecommendationStep();
  const crawlSitemap = useCrawlSitemap();
  const addSitemapMutation = useAddSitemap();
  const deleteSitemapMutation = useDeleteSitemap();
  const crawlSitemapEntryMutation = useCrawlSitemapEntry();
  const declineRec = useDeclineSerpRecommendation();
  const updateUrl = useUpdateRecommendationUrl();
  const setFocusKeywordMutation = useSetPageFocusKeyword();

  const { data: sitemaps, queryKey: sitemapsQueryKey } = useListSitemaps(id, {
    query: { enabled: !!id, queryKey: getListSitemapsQueryKey(id) },
  });

  const { data: strategyNotes } = useGetSerpStrategyNotes(id, {
    query: { enabled: !!id, queryKey: getGetSerpStrategyNotesQueryKey(id) },
  });

  const { data: focusKeywords } = useGetPageFocusKeywords(id, {
    query: { enabled: !!id, queryKey: getGetPageFocusKeywordsQueryKey(id) },
  });

  const selectedCompetitorId = Number(competitorTab) || 0;

  const { data: competitorStrategyNotes } = useGetCompetitorStrategyNotes(
    id,
    selectedCompetitorId,
    {
      query: {
        enabled: !!id && !!selectedCompetitorId,
        queryKey: getGetCompetitorStrategyNotesQueryKey(id, selectedCompetitorId),
      },
    },
  );

  const upsertStrategyNotes = useUpsertCompetitorStrategyNotes();

  const { data: allUsers } = useListUsers({ query: { enabled: canEdit, queryKey: ["users"] } });

  useEffect(() => {
    setStrategyDraftNotes(competitorStrategyNotes?.notes ?? "");
    setStrategyDraftInstructions(competitorStrategyNotes?.instructions ?? "");
    setStrategyDraftAssigneeId(
      competitorStrategyNotes?.assignedToUserId
        ? String(competitorStrategyNotes.assignedToUserId)
        : "none",
    );
  }, [competitorStrategyNotes, competitorTab]);

  const handleSaveStrategyNotes = () => {
    if (!selectedCompetitorId) return;
    upsertStrategyNotes.mutate(
      {
        websiteId: id,
        competitorId: selectedCompetitorId,
        data: {
          notes: strategyDraftNotes.trim() || null,
          instructions: strategyDraftInstructions.trim() || null,
          assignedToUserId:
            strategyDraftAssigneeId !== "none" ? Number(strategyDraftAssigneeId) : null,
        },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getGetCompetitorStrategyNotesQueryKey(id, selectedCompetitorId),
          });
          toast({ title: "Strategy notes saved" });
        },
        onError: () => {
          toast({ title: "Failed to save", variant: "destructive" });
        },
      },
    );
  };

  const invalidateRecommendations = () =>
    queryClient.invalidateQueries({ queryKey: getGetSerpRecommendationsQueryKey(id) });

  const invalidateStrategyNotes = () =>
    queryClient.invalidateQueries({ queryKey: getGetSerpStrategyNotesQueryKey(id) });

  const toggleStep = (
    recommendationId: number,
    stepIndex: number,
    completed: boolean,
  ) => {
    if (!canEdit) return;
    const args = { websiteId: id, recommendationId, stepIndex };
    const onSettled = {
      onSettled: () => {
        invalidateRecommendations();
        invalidateStrategyNotes();
      },
    };
    if (completed) {
      uncompleteStep.mutate(args, onSettled);
    } else {
      completeStep.mutate(args, onSettled);
    }
  };

  const invalidateConfig = () =>
    queryClient.invalidateQueries({ queryKey: getGetSerpConfigQueryKey(id) });
  const invalidateAnalytics = () => {
    queryClient.invalidateQueries({ queryKey: getGetShareOfVoiceQueryKey(id) });
    queryClient.invalidateQueries({ queryKey: getGetCompetitorMovementsQueryKey(id, period) });
    queryClient.invalidateQueries({ queryKey: getGetSerpFeaturesQueryKey(id) });
    queryClient.invalidateQueries({ queryKey: getGetKeywordRankingsQueryKey(id) });
  };
  const invalidateKeywords = () => {
    // No-params key prefix-matches every page/search/sort combination.
    queryClient.invalidateQueries({ queryKey: getSearchPriorityKeywordsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListPriorityKeywordsQueryKey(id) });
    invalidateConfig();
    invalidateAnalytics();
  };
  const invalidateCompetitors = () => {
    queryClient.invalidateQueries({ queryKey: getListCompetitorsQueryKey(id) });
    invalidateConfig();
    invalidateAnalytics();
  };

  const handleDismissRec = (recId: number) => {
    setDismissingRecId(recId);
    setDismissReason("");
  };

  const handleDismissConfirm = () => {
    if (dismissingRecId == null || !dismissReason.trim()) return;
    declineRec.mutate(
      { websiteId: id, recommendationId: dismissingRecId, data: { reason: dismissReason } },
      {
        onSuccess: () => {
          setDismissingRecId(null);
          setDismissReason("");
          invalidateRecommendations();
          queryClient.invalidateQueries({ queryKey: getGetSerpStrategyNotesQueryKey(id) });
          toast({ title: "Dismissed", description: "Logged and excluded from future AI generations." });
        },
        onError: () => toast({ title: "Failed to dismiss", variant: "destructive" }),
      },
    );
  };

  const handleChangeUrl = (recId: number, currentUrl: string | null) => {
    setChangeUrlRecId(recId);
    setChangeUrlValue(currentUrl ?? "");
    setChangeUrlFocusKeyword("");
  };

  const handleChangeUrlConfirm = async () => {
    if (changeUrlRecId == null) return;
    const url = changeUrlValue.trim();
    try {
      await updateUrl.mutateAsync({
        websiteId: id,
        recommendationId: changeUrlRecId,
        data: { targetPageUrl: url || null },
      });
      if (url && changeUrlFocusKeyword.trim()) {
        await setFocusKeywordMutation.mutateAsync({
          websiteId: id,
          data: { url, focusKeyword: changeUrlFocusKeyword.trim(), source: "manual" },
        });
        queryClient.invalidateQueries({ queryKey: getGetPageFocusKeywordsQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetSerpStrategyNotesQueryKey(id) });
      }
      setChangeUrlRecId(null);
      setChangeUrlValue("");
      setChangeUrlFocusKeyword("");
      invalidateRecommendations();
      toast({ title: "URL updated" });
    } catch {
      toast({ title: "Failed to update", variant: "destructive" });
    }
  };

  const handleDismissStep = (recId: number, stepIdx: number) => {
    setDismissedSteps((prev) => {
      const next = new Set(prev);
      next.add(`${recId}:${stepIdx}`);
      return next;
    });
  };

  const movementRows = movements?.movements ?? [];
  const {
    sorted: sortedMovements,
    sortKey: movementsSortKey,
    sortDir: movementsSortDir,
    toggleSort: movementsToggleSort,
  } = useSortableTable(movementRows, {
    keyword: (m) => m.keyword,
    ourPrev: (m) => m.ourPreviousPosition,
    ourNow: (m) => m.ourCurrentPosition,
    delta: (m) => m.delta,
    takenBy: (m) => m.takenByLabel ?? m.takenByDomain,
  });

  const featureRows = features?.rows ?? [];
  const {
    sorted: sortedFeatureRows,
    sortKey: featuresSortKey,
    sortDir: featuresSortDir,
    toggleSort: featuresToggleSort,
  } = useSortableTable(
    featureRows,
    {
      keyword: (row) => row.keyword,
    },
    { initialKey: "keyword", initialDir: "asc" },
  );

  const rankingRows = rankings?.rows ?? [];
  const {
    sorted: sortedRankingRows,
    sortKey: rankingsSortKey,
    sortDir: rankingsSortDir,
    toggleSort: rankingsToggleSort,
  } = useSortableTable(
    rankingRows,
    {
      keyword: (row) => row.keyword,
      gap: (row) => row.gapToBestCompetitor,
    },
    { initialKey: "keyword", initialDir: "asc" },
  );

  // Per-competitor keyword breakdown: which keywords each competitor ranks
  // for, and which of those we're missing or trailing on. Derived purely from
  // the rankings grid data already loaded above — no extra API calls.
  type CompetitorKeywordRow = {
    keywordId: number;
    keyword: string;
    theirPosition: number;
    ourPosition: number | null;
    delta: number | null; // ourPosition - theirPosition; positive = we're behind
    features: string[];
  };
  const competitorBreakdown = (competitors ?? []).map((c) => {
    const ranksFor: CompetitorKeywordRow[] = [];
    const gaps: CompetitorKeywordRow[] = [];
    for (const row of rankingRows) {
      const theirPosition = row.positions[c.domain];
      if (theirPosition == null) continue;
      const featureNames = Object.entries(row.features)
        .filter(([, owner]) => owner === c.domain)
        .map(([f]) => f);
      const entry: CompetitorKeywordRow = {
        keywordId: row.keywordId,
        keyword: row.keyword,
        theirPosition,
        ourPosition: row.ourPosition,
        delta: row.ourPosition != null ? row.ourPosition - theirPosition : null,
        features: featureNames,
      };
      ranksFor.push(entry);
      if (row.ourPosition == null || row.ourPosition > theirPosition) {
        gaps.push(entry);
      }
    }
    ranksFor.sort((a, b) => a.theirPosition - b.theirPosition);
    gaps.sort((a, b) => a.theirPosition - b.theirPosition);
    return { competitor: c, ranksFor, gaps };
  });

  useEffect(() => {
    if (!competitorTab && competitorBreakdown.length > 0) {
      setCompetitorTab(String(competitorBreakdown[0].competitor.id));
    }
  }, [competitorTab, competitorBreakdown]);

  const activeCompetitorBreakdown = competitorBreakdown.find(
    (b) => String(b.competitor.id) === competitorTab,
  );
  const activeCompetitorId = activeCompetitorBreakdown?.competitor.id;
  const { data: keywordProfile, isLoading: isLoadingKeywordProfile } =
    useGetCompetitorRankedKeywords(id, activeCompetitorId ?? 0, {
      query: {
        enabled: !!id && !!activeCompetitorId,
        queryKey: getGetCompetitorRankedKeywordsQueryKey(id, activeCompetitorId ?? 0),
      },
    });
  const discoverKeywords = useDiscoverCompetitorKeywords();
  const activeCompetitorRows = activeCompetitorBreakdown
    ? competitorView === "ranks_for"
      ? activeCompetitorBreakdown.ranksFor
      : competitorView === "gaps"
        ? activeCompetitorBreakdown.gaps
        : []
    : [];
  const filteredCompetitorRows = competitorSearch.trim()
    ? activeCompetitorRows.filter((r) =>
        r.keyword.toLowerCase().includes(competitorSearch.trim().toLowerCase()),
      )
    : activeCompetitorRows;
  const filteredProfileRows = competitorSearch.trim()
    ? (keywordProfile?.rows ?? []).filter((r) =>
        r.keyword.toLowerCase().includes(competitorSearch.trim().toLowerCase()),
      )
    : (keywordProfile?.rows ?? []);

  const handleDiscoverKeywords = () => {
    setDiscoverConfirmOpen(true);
  };

  const confirmDiscoverKeywords = () => {
    if (!activeCompetitorId) return;
    setDiscoverConfirmOpen(false);
    discoverKeywords.mutate(
      { websiteId: id, competitorId: activeCompetitorId, data: {} },
      {
        onSuccess: (data) => {
          queryClient.invalidateQueries({
            queryKey: getGetCompetitorRankedKeywordsQueryKey(id, activeCompetitorId),
          });
          toast({
            title: "Keyword discovery complete",
            description: `Found ${data.keywordCount} keywords for ${data.domain}.`,
          });
        },
        onError: (err) =>
          toast({
            title: "Discovery failed",
            description: err.message,
            variant: "destructive",
          }),
      },
    );
  };

  const handleExportCompetitorKeywords = () => {
    if (!activeCompetitorBreakdown) return;
    const label =
      activeCompetitorBreakdown.competitor.label || activeCompetitorBreakdown.competitor.domain;
    const downloaded = exportToCsv(
      assetFileName(website?.domain, `vs-${activeCompetitorBreakdown.competitor.domain}-${competitorView}`, id),
      filteredCompetitorRows,
      [
        { header: "Keyword", accessor: (r: CompetitorKeywordRow) => r.keyword },
        { header: `${label} Position`, accessor: (r: CompetitorKeywordRow) => r.theirPosition },
        { header: "Our Position", accessor: (r: CompetitorKeywordRow) => r.ourPosition ?? "Not ranking" },
        { header: "Gap", accessor: (r: CompetitorKeywordRow) => r.delta ?? "" },
        { header: "SERP Features Held", accessor: (r: CompetitorKeywordRow) => r.features.join("; ") },
      ],
    );
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No keywords match the current filters.", variant: "destructive" });
    }
  };

  const handleExportProfileKeywords = () => {
    if (!activeCompetitorBreakdown) return;
    const downloaded = exportToCsv(
      assetFileName(website?.domain, `vs-${activeCompetitorBreakdown.competitor.domain}-full-keyword-profile`, id),
      filteredProfileRows,
      [
        { header: "Keyword", accessor: (r) => r.keyword },
        { header: "Position", accessor: (r) => r.position ?? "" },
        { header: "Search Volume", accessor: (r) => r.searchVolume ?? "" },
        { header: "CPC", accessor: (r) => r.cpc ?? "" },
        { header: "Competition", accessor: (r) => r.competition ?? "" },
        { header: "URL", accessor: (r) => r.url ?? "" },
        { header: "Already Tracked", accessor: (r) => (r.isTracked ? "yes" : "no") },
      ],
    );
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No keywords match the current filters.", variant: "destructive" });
    }
  };

  // Mirror the persisted sitemap URL into the input until the user edits it, so
  // refetches don't clobber an in-progress edit. Must run before any early
  // return so the hook order stays stable across renders (React #310).
  useEffect(() => {
    if (!sitemapDirty) {
      setSitemapUrl(config?.sitemapUrl ?? "");
    }
  }, [config?.sitemapUrl, sitemapDirty]);

  if (assetNotFound) {
    return <div className="text-center py-12 text-muted-foreground">Website not found</div>;
  }

  if (isLoadingConfig || isResolvingAsset) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-full sm:w-[300px]" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  const website = detail?.website;
  const trackedQueries = (detail?.topQueries ?? []).map((q) => q.query);
  const existingKeywords = new Set((keywords ?? []).map((k) => k.keyword.toLowerCase()));
  const promoteOptions = trackedQueries.filter((q) => !existingKeywords.has(q.toLowerCase()));

  const handleConfigChange = (patch: {
    frequency?: "daily" | "weekly" | "monthly";
    enabled?: boolean;
  }) => {
    updateConfig.mutate(
      { websiteId: id, data: patch },
      {
        onSuccess: () => {
          invalidateConfig();
          toast({ title: "Tracking settings updated" });
        },
        onError: (err) =>
          toast({ title: "Update failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleSaveSitemap = () => {
    updateConfig.mutate(
      { websiteId: id, data: { sitemapUrl: sitemapUrl.trim() || null } },
      {
        onSuccess: () => {
          invalidateConfig();
          setSitemapDirty(false);
          toast({ title: "Sitemap URL saved" });
        },
        onError: (err) =>
          toast({ title: "Save failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleCrawlSitemap = () => {
    crawlSitemap.mutate(
      { websiteId: id },
      {
        onSuccess: (data) => {
          invalidateConfig();
          toast({ title: "Sitemap crawl complete", description: data.message });
        },
        onError: (err) =>
          toast({ title: "Crawl failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const invalidateSitemaps = () =>
    queryClient.invalidateQueries({ queryKey: getListSitemapsQueryKey(id) });

  const handleAddSitemap = () => {
    const url = newSitemapUrl.trim();
    if (!url) return;
    addSitemapMutation.mutate(
      { websiteId: id, data: { url, label: newSitemapLabel.trim() || undefined } },
      {
        onSuccess: () => {
          invalidateSitemaps();
          setNewSitemapUrl("");
          setNewSitemapLabel("");
          toast({ title: "Sitemap added" });
        },
        onError: (err) =>
          toast({ title: "Failed to add sitemap", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleDeleteSitemap = (sitemapId: number) => {
    deleteSitemapMutation.mutate(
      { websiteId: id, sitemapId },
      {
        onSuccess: () => {
          invalidateSitemaps();
          toast({ title: "Sitemap removed" });
        },
        onError: (err) =>
          toast({ title: "Failed to remove sitemap", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleCrawlSitemapEntry = (sitemapId: number) => {
    setCrawlingSitemapId(sitemapId);
    crawlSitemapEntryMutation.mutate(
      { websiteId: id, sitemapId },
      {
        onSuccess: (data) => {
          invalidateSitemaps();
          toast({ title: "Crawl complete", description: `${data.pageCount} pages captured` });
        },
        onError: (err) =>
          toast({ title: "Crawl failed", description: err.message, variant: "destructive" }),
        onSettled: () => setCrawlingSitemapId(null),
      },
    );
  };

  // "Off" in the schedule dropdown means scheduling is disabled (manual-only).
  // Picking a cadence re-enables scheduling with that cadence.
  const scheduleValue = config?.enabled ? (config.frequency ?? "weekly") : "off";
  // Turning a schedule OFF costs nothing — apply immediately. Turning it ON (or
  // switching cadence) incurs recurring spend, so confirm the estimate first.
  const handleScheduleChange = (value: string) => {
    if (value === "off") {
      handleConfigChange({ enabled: false });
    } else {
      setPendingSchedule(value as "daily" | "weekly" | "monthly");
    }
  };

  const keywordCount = config?.keywordCount ?? 0;
  const costPerQuery = config?.costPerQueryUsd ?? 0.002;
  const RUNS_PER_MONTH = { daily: 30, weekly: 52 / 12, monthly: 1 } as const;
  const scanCostEstimate = keywordCount * costPerQuery;
  const scheduleMonthlyEstimate = pendingSchedule
    ? keywordCount * costPerQuery * RUNS_PER_MONTH[pendingSchedule]
    : 0;

  const confirmSchedule = () => {
    if (!pendingSchedule) return;
    handleConfigChange({ frequency: pendingSchedule, enabled: true });
    setPendingSchedule(null);
  };

  const handleScanNow = () => {
    if (keywordCount === 0) {
      toast({
        title: "No keywords to scan",
        description: "Add at least one priority keyword first.",
        variant: "destructive",
      });
      return;
    }
    setConfirmScanOpen(true);
  };

  const confirmScan = () => {
    setConfirmScanOpen(false);
    runScan.mutate(
      { websiteId: id },
      {
        onSuccess: () => {
          toast({
            title: "Scan started",
            description: "Ranking data is being pulled in the background. Refresh in a minute to see results.",
          });
          // Delay the refetch so background work has time to complete
          setTimeout(() => {
            invalidateConfig();
            invalidateAnalytics();
          }, 60_000);
        },
        onError: (err) =>
          toast({ title: "Scan failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  // Manual clicks always force a fresh run so the user gets a current AI review
  // (and the latest crawled page inventory) instead of the cached 6h batch.
  const handleGenerateReco = () => {
    generateReco.mutate(
      { websiteId: id, data: { force: true } },
      {
        onSuccess: (data) => {
          queryClient.invalidateQueries({ queryKey: getGetSerpRecommendationsQueryKey(id) });
          toast({
            title: "Recommendations generated",
            description: `Claude produced ${data.recommendations.length} keyword recommendation${data.recommendations.length === 1 ? "" : "s"}.`,
          });
        },
        onError: (err) => {
          const status = (err as { status?: number })?.status;
          toast({
            title: status === 409 ? "Already generating" : "Generation failed",
            description:
              status === 409
                ? "Claude is still working on the last request — give it a minute and the recommendations will appear."
                : err.message,
            variant: status === 409 ? "default" : "destructive",
          });
        },
      },
    );
  };

  const handleAddKeyword = (keyword: string, source: "manual" | "promoted") => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    setAddingKeywords((prev) => new Set(prev).add(trimmed.toLowerCase()));
    addKeyword.mutate(
      { websiteId: id, data: { keyword: trimmed, source } },
      {
        onSuccess: () => {
          invalidateKeywords();
          setNewKeyword("");
          setPromoteValue("");
          toast({ title: "Keyword added", description: trimmed });
        },
        onError: (err) => {
          if (err.status === 409) {
            // Only the current page of keywords is loaded client-side, so a
            // duplicate on another page surfaces here — keep it friendly.
            toast({ title: "Already tracked", description: `"${trimmed}" is already in your priority keywords.` });
          } else {
            toast({ title: "Failed to add keyword", description: err.message, variant: "destructive" });
          }
        },
        onSettled: () =>
          setAddingKeywords((prev) => {
            const next = new Set(prev);
            next.delete(trimmed.toLowerCase());
            return next;
          }),
      },
    );
  };

  const handleBulkImport = () => {
    const keywords = bulkImportText
      .split(/[\n,]+/)
      .map((k) => k.trim())
      .filter(Boolean);
    if (keywords.length === 0) return;
    bulkAddKeywords.mutate(
      { websiteId: id, data: { keywords } },
      {
        onSuccess: (res) => {
          invalidateKeywords();
          setBulkImportOpen(false);
          setBulkImportText("");
          toast({
            title: `Bulk import complete`,
            description: `${res.added} added, ${res.skipped} skipped (already tracked)`,
          });
        },
        onError: (err) =>
          toast({ title: "Bulk import failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleExportKeywords = async () => {
    // The card only holds one page, so fetch the full list just for export.
    setIsExportingKeywords(true);
    try {
      const all = await listPriorityKeywords(id);
      const downloaded = exportToCsv(assetFileName(website?.domain, "priority-keywords", id), all, [
        { header: "Keyword", accessor: (k) => k.keyword },
        { header: "Source", accessor: (k) => k.source },
        { header: "Added At", accessor: (k) => k.createdAt },
      ]);
      if (!downloaded) {
        toast({ title: "Nothing to export", description: "No priority keywords to export.", variant: "destructive" });
      }
    } catch {
      toast({ title: "Export failed", description: "Could not load the full keyword list. Please try again.", variant: "destructive" });
    } finally {
      setIsExportingKeywords(false);
    }
  };

  const handleDeleteKeyword = (keywordId: number) => {
    deleteKeyword.mutate(
      { websiteId: id, keywordId },
      {
        onSuccess: () => {
          invalidateKeywords();
          toast({ title: "Keyword removed" });
        },
        onError: (err) =>
          toast({ title: "Failed to remove keyword", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleAddCompetitor = () => {
    const domain = newCompetitorDomain.trim();
    if (!domain) return;
    addCompetitor.mutate(
      { websiteId: id, data: { domain, label: newCompetitorLabel.trim() || null } },
      {
        onSuccess: () => {
          invalidateCompetitors();
          setNewCompetitorDomain("");
          setNewCompetitorLabel("");
          toast({ title: "Competitor added", description: domain });
        },
        onError: (err) =>
          toast({ title: "Failed to add competitor", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleAddFromDirectory = () => {
    const states = Array.from(directoryStates);
    if (states.length === 0) return;
    addFromDirectory.mutate(
      { websiteId: id, data: { states } },
      {
        onSuccess: (result) => {
          invalidateCompetitors();
          setDirectoryOpen(false);
          setDirectoryStates(new Set());
          toast({
            title: result.added > 0 ? "Competitors added" : "Nothing to add",
            description:
              result.added > 0
                ? `Added ${result.added} competitor${result.added !== 1 ? "s" : ""}${result.skipped > 0 ? ` · ${result.skipped} already tracked or skipped` : ""}.`
                : "Every directory competitor in those states is already tracked here.",
          });
        },
        onError: (err) =>
          toast({ title: "Failed to add from directory", description: err.message, variant: "destructive" }),
      },
    );
  };

  const handleDeleteCompetitor = (competitorId: number) => {
    deleteCompetitor.mutate(
      { websiteId: id, competitorId },
      {
        onSuccess: () => {
          invalidateCompetitors();
          toast({ title: "Competitor removed" });
        },
        onError: (err) =>
          toast({ title: "Failed to remove competitor", description: err.message, variant: "destructive" }),
      },
    );
  };

  const sovEntities = sov?.entities ?? [];
  const trendDomains = sovEntities.map((e) => e.domain);
  const trendData = (sov?.trend ?? []).map((point) => {
    const row: Record<string, string | number> = { date: point.date };
    for (const entry of point.entries) {
      row[entry.domain] = entry.sov;
    }
    return row;
  });
  const labelFor = (domain: string) => {
    const ent = sovEntities.find((e) => e.domain === domain);
    if (ent?.isUs) return `${domain} (us)`;
    return ent?.label ? `${ent.label}` : domain;
  };

  const handleExportSov = () => {
    const downloaded = exportToCsv(
      assetFileName(website?.domain, "share-of-voice", id),
      sovEntities,
      [
        { header: "Domain", accessor: (e) => e.domain },
        { header: "Label", accessor: (e) => e.label ?? "" },
        { header: "Is Us", accessor: (e) => (e.isUs ? "yes" : "no") },
        { header: "Share of Voice %", accessor: (e) => e.sov },
      ],
    );
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No share of voice data to export.", variant: "destructive" });
    }
  };

  const handleExportRankings = () => {
    const competitorEntities = (rankings?.entities ?? []).filter((e) => !e.isUs);
    const downloaded = exportToCsv(
      assetFileName(website?.domain, "keyword-rankings", id),
      rankingRows,
      [
        { header: "Keyword", accessor: (r) => r.keyword },
        ...competitorEntities.map((e) => ({
          header: e.label || e.domain,
          accessor: (r: (typeof rankingRows)[number]) => r.positions[e.domain] ?? "",
        })),
        { header: "Our Position", accessor: (r) => r.ourPosition ?? "" },
      ],
    );
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No keyword rankings to export.", variant: "destructive" });
    }
  };

  const handleExportMovements = () => {
    const downloaded = exportToCsv(
      assetFileName(website?.domain, `competitor-movements-${period}`, id),
      movements?.movements ?? [],
      [
        { header: "Keyword", accessor: (m) => m.keyword },
        { header: "Our Previous Position", accessor: (m) => m.ourPreviousPosition ?? "" },
        { header: "Our Current Position", accessor: (m) => m.ourCurrentPosition ?? "" },
        { header: "Delta", accessor: (m) => m.delta },
        { header: "Taken By", accessor: (m) => m.takenByLabel ?? m.takenByDomain ?? "" },
      ],
    );
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No competitor movements to export.", variant: "destructive" });
    }
  };

  return (
    <div className="flex gap-6 items-start">
      {/* Sticky page-section navigator — visible on xl+ screens */}
      <nav className="hidden xl:flex flex-col sticky top-4 w-44 shrink-0 gap-0.5 pt-1">
        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest px-3 mb-2">
          On this page
        </p>
        {SOV_SECTIONS.map(({ id, label }) => (
          <a
            key={id}
            href={`#sov-${id}`}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(`sov-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className={`flex items-center rounded-md px-3 py-1.5 text-sm transition-colors leading-tight ${
              activeSection === id
                ? "bg-muted text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
            }`}
          >
            {label}
          </a>
        ))}
      </nav>

      {/* Main content */}
      <div className="flex-1 min-w-0 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href={websitePath(id, website?.domain)} className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-6 w-6" />
          </Link>
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
              <Target className="h-7 w-7 text-primary" /> Share of Voice
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {website?.displayName || website?.domain || "Website"} — competitor SERP tracking
            </p>
          </div>
        </div>
      </div>

      {/* Tracking Config */}
      <Card id="sov-tracking-config" className="scroll-mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" /> Tracking Configuration
          </CardTitle>
          <CardDescription>
            Tracks your priority keywords against competitors on Google. Costs are estimates.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Schedule</div>
              <Select
                value={scheduleValue}
                onValueChange={handleScheduleChange}
                disabled={!canEdit}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off (manual only)</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {scheduleValue === "off"
                  ? "Scheduled scans are off — use Scan now."
                  : `Auto-scans ${scheduleValue}.`}
              </p>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Scan now</div>
              <Button
                variant="outline"
                className="h-10 w-full"
                onClick={handleScanNow}
                disabled={!canEdit || runScan.isPending}
              >
                <RefreshCw
                  className={`h-4 w-4 mr-2 ${runScan.isPending ? "animate-spin" : ""}`}
                />
                {runScan.isPending ? "Scanning…" : "Scan now"}
              </Button>
              <p className="text-xs text-muted-foreground">Run a one-off scan immediately.</p>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Scope</div>
              <div className="text-sm h-10 flex items-center">
                {config?.keywordCount ?? 0} keywords · {config?.competitorCount ?? 0} competitors
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Est. Monthly Cost</div>
              <div className="text-2xl font-bold">
                ${config?.estimatedMonthlyCostUsd?.toFixed(2) ?? "0.00"}
              </div>
              <div className="text-xs text-muted-foreground">
                {config?.estimatedMonthlyQueries?.toLocaleString() ?? 0} queries · $
                {config?.costPerQueryUsd?.toFixed(3) ?? "0.000"}/query
              </div>
            </div>
          </div>
          {config?.lastTrackedAt && (
            <p className="text-xs text-muted-foreground mt-4">
              Last tracked: {format(parseISO(config.lastTrackedAt), "MMM d, yyyy h:mm a")}
            </p>
          )}

          <div className="mt-6 border-t pt-4">
            <div className="text-sm font-medium mb-1">Page inventory (sitemaps)</div>
            <p className="text-xs text-muted-foreground mb-3">
              Add one or more sitemap.xml URLs and crawl them. AI recommendations will then
              reference the exact existing pages for each keyword.
            </p>

            {/* Existing sitemap entries */}
            {sitemaps && sitemaps.length > 0 && (
              <div className="space-y-2 mb-3">
                {sitemaps.map((sm) => {
                  const isCrawlingThis = crawlingSitemapId === sm.id && crawlSitemapEntryMutation.isPending;
                  return (
                    <div
                      key={sm.id}
                      className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="truncate font-mono text-xs text-foreground">{sm.url}</div>
                        {sm.label && (
                          <div className="text-xs text-muted-foreground">{sm.label}</div>
                        )}
                        <div className="flex items-center gap-2 mt-0.5">
                          <Badge
                            variant={
                              sm.status === "done"
                                ? "default"
                                : sm.status === "error"
                                  ? "destructive"
                                  : "secondary"
                            }
                            className="text-[10px] px-1.5 py-0"
                          >
                            {sm.status}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {sm.pageCount} pages
                            {sm.crawledAt
                              ? ` · crawled ${format(parseISO(sm.crawledAt), "MMM d, yyyy")}`
                              : ""}
                          </span>
                          {sm.status === "error" && sm.errorMessage && (
                            <span className="text-xs text-destructive truncate max-w-[200px]">
                              {sm.errorMessage}
                            </span>
                          )}
                        </div>
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleCrawlSitemapEntry(sm.id)}
                            disabled={isCrawlingThis}
                            title="Crawl this sitemap"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${isCrawlingThis ? "animate-spin" : ""}`}
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:text-destructive"
                            onClick={() => handleDeleteSitemap(sm.id)}
                            disabled={deleteSitemapMutation.isPending}
                            title="Remove sitemap"
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add new sitemap form */}
            {canEdit && (
              <div className="space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input
                    placeholder="https://example.com/sitemap.xml"
                    value={newSitemapUrl}
                    onChange={(e) => setNewSitemapUrl(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddSitemap()}
                    className="sm:max-w-md"
                  />
                  <Input
                    placeholder="Label (optional)"
                    value={newSitemapLabel}
                    onChange={(e) => setNewSitemapLabel(e.target.value)}
                    className="sm:max-w-[160px]"
                  />
                  <Button
                    variant="outline"
                    onClick={handleAddSitemap}
                    disabled={!newSitemapUrl.trim() || addSitemapMutation.isPending}
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Add sitemap
                  </Button>
                </div>
              </div>
            )}

            {(!sitemaps || sitemaps.length === 0) && !canEdit && (
              <p className="text-xs text-muted-foreground">No sitemaps added yet.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Priority Keywords */}
        <Card id="sov-priority-keywords" className="scroll-mt-4">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5" /> Priority Keywords
                  {keywordTotal > 0 ? (
                    <span className="text-sm font-normal text-muted-foreground">({keywordTotal.toLocaleString()})</span>
                  ) : null}
                </CardTitle>
                <CardDescription className="mt-1">Keywords tracked for share-of-voice analysis.</CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {keywordPage !== undefined ? (
                  <Button variant="outline" size="sm" onClick={handleExportKeywords} disabled={isExportingKeywords}>
                    <Download className="h-3.5 w-3.5 mr-1.5" /> {isExportingKeywords ? "Exporting…" : "Export CSV"}
                  </Button>
                ) : null}
                {canEdit && (
                  <Button variant="outline" size="sm" onClick={() => setBulkImportOpen(true)}>
                    <Upload className="h-3.5 w-3.5 mr-1.5" /> Bulk Import
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {canEdit && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    placeholder="Add a keyword…"
                    value={newKeyword}
                    onChange={(e) => setNewKeyword(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddKeyword(newKeyword, "manual")}
                  />
                  <Button
                    onClick={() => handleAddKeyword(newKeyword, "manual")}
                    disabled={!newKeyword.trim() || addKeyword.isPending}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {promoteOptions.length > 0 && (
                  <div className="flex gap-2">
                    <Select value={promoteValue} onValueChange={setPromoteValue}>
                      <SelectTrigger>
                        <SelectValue placeholder="Promote from top queries…" />
                      </SelectTrigger>
                      <SelectContent>
                        {promoteOptions.slice(0, 30).map((q) => (
                          <SelectItem key={q} value={q}>
                            {q}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="outline"
                      onClick={() => handleAddKeyword(promoteValue, "promoted")}
                      disabled={!promoteValue || addKeyword.isPending}
                    >
                      Promote
                    </Button>
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search keywords…"
                  value={kwSearch}
                  onChange={(e) => {
                    setKwSearch(e.target.value);
                    setKwPage(1);
                  }}
                />
              </div>
              <Select
                value={kwSort}
                onValueChange={(v) => {
                  setKwSort(v as typeof kwSort);
                  setKwPage(1);
                }}
              >
                <SelectTrigger className="w-full sm:w-[150px] shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="keyword-asc">Keyword A–Z</SelectItem>
                  <SelectItem value="keyword-desc">Keyword Z–A</SelectItem>
                  <SelectItem value="newest">Newest first</SelectItem>
                  <SelectItem value="oldest">Oldest first</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              {keywords?.length ? (
                keywords.map((k) => (
                  <div
                    key={k.id}
                    className="flex flex-wrap items-center justify-between gap-y-2 gap-2 p-2 rounded-md border bg-muted/20"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium text-sm">{k.keyword}</span>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {k.source}
                      </Badge>
                    </div>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => handleDeleteKeyword(k.id)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground py-4 text-center">
                  {kwSearch.trim() ? "No keywords match your search." : "No keywords tracked yet."}
                </p>
              )}
            </div>
            {keywordTotal > KW_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-y-2 pt-1">
                <p className="text-xs text-muted-foreground">
                  Page {kwPage.toLocaleString()} of {kwTotalPages.toLocaleString()} · {keywordTotal.toLocaleString()} keyword{keywordTotal !== 1 ? "s" : ""}
                  {isFetchingKeywords ? " · loading…" : ""}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={kwPage <= 1}
                    onClick={() => setKwPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={kwPage >= kwTotalPages}
                    onClick={() => setKwPage((p) => Math.min(kwTotalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Competitors */}
        <Card id="sov-competitors" className="scroll-mt-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" /> Competitors
            </CardTitle>
            <CardDescription>Named competitor domains tracked against your site.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {canEdit && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder="competitor.com"
                  value={newCompetitorDomain}
                  onChange={(e) => setNewCompetitorDomain(e.target.value)}
                />
                <Input
                  placeholder="Label (optional)"
                  value={newCompetitorLabel}
                  onChange={(e) => setNewCompetitorLabel(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddCompetitor()}
                />
                <Button
                  onClick={handleAddCompetitor}
                  disabled={!newCompetitorDomain.trim() || addCompetitor.isPending}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            )}
            {canEdit && directoryStateOptions.length > 0 && (
              <Popover open={directoryOpen} onOpenChange={setDirectoryOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="w-full sm:w-auto">
                    <Users className="h-3.5 w-3.5 mr-1.5" /> Add from directory by state
                    {directoryStates.size > 0 ? ` (${directoryStates.size})` : ""}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64" align="start">
                  <div className="space-y-3">
                    <p className="text-sm font-medium">Pick one or more states</p>
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {directoryStateOptions.map(({ state, count }) => (
                        <label key={state} className="flex items-center gap-2 text-sm cursor-pointer">
                          <Checkbox
                            checked={directoryStates.has(state)}
                            onCheckedChange={(checked) =>
                              setDirectoryStates((prev) => {
                                const next = new Set(prev);
                                if (checked) next.add(state);
                                else next.delete(state);
                                return next;
                              })
                            }
                          />
                          <span className="flex-1">{state}</span>
                          <span className="text-xs text-muted-foreground">
                            {count} competitor{count !== 1 ? "s" : ""}
                          </span>
                        </label>
                      ))}
                    </div>
                    <Button
                      className="w-full"
                      size="sm"
                      onClick={handleAddFromDirectory}
                      disabled={directoryStates.size === 0 || addFromDirectory.isPending}
                    >
                      {addFromDirectory.isPending ? "Adding…" : "Add all in selected states"}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Adds every competitor from your global Competitors directory in those states. Already-tracked domains are skipped.
                    </p>
                  </div>
                </PopoverContent>
              </Popover>
            )}
            <div className="space-y-2">
              {competitors?.length ? (
                competitors.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-y-2 gap-2 p-2 rounded-md border bg-muted/20"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium text-sm">{c.domain}</span>
                      {c.label && (
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {c.label}
                        </Badge>
                      )}
                    </div>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => handleDeleteCompetitor(c.id)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground py-4 text-center">No competitors tracked yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Share of Voice */}
      <Card id="sov-share-of-voice" className="scroll-mt-4">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Share of Voice</CardTitle>
            <CardDescription>
              % of priority keywords ranking in the top 10
              {sov?.latestDate ? ` · latest ${format(parseISO(sov.latestDate), "MMM d, yyyy")}` : ""}
            </CardDescription>
          </div>
          {sovEntities.length > 0 && (
            <Button variant="outline" size="sm" onClick={handleExportSov}>
              <Download className="h-4 w-4 mr-2" /> Export
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          {isLoadingSov ? (
            <Skeleton className="h-[300px] w-full" />
          ) : sovEntities.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No share-of-voice data yet. Add keywords and competitors, then run tracking.
            </p>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {sovEntities.map((e, i) => (
                  <div
                    key={e.domain}
                    className={`p-4 rounded-lg border ${e.isUs ? "border-primary/40 bg-primary/5" : "bg-muted/20"}`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }}
                      />
                      <span className="text-sm font-medium truncate" title={e.domain}>
                        {e.isUs ? "Us" : e.label || e.domain}
                      </span>
                    </div>
                    <div className="text-2xl font-bold">{e.sov.toFixed(1)}%</div>
                    <div className="text-xs text-muted-foreground truncate">{e.domain}</div>
                  </div>
                ))}
              </div>
              {trendData.length > 1 && (
                <div className="h-[300px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData} margin={{ top: 5, right: 30, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(val) => format(parseISO(val), "MMM d")}
                        stroke="hsl(var(--muted-foreground))"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        stroke="hsl(var(--muted-foreground))"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        unit="%"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "hsl(var(--card))",
                          borderColor: "hsl(var(--border))",
                          color: "hsl(var(--foreground))",
                        }}
                        labelFormatter={(val) => format(parseISO(val), "MMM d, yyyy")}
                        formatter={(value: number, name: string) => [`${value.toFixed(1)}%`, labelFor(name)]}
                      />
                      <Legend formatter={(value) => labelFor(value)} />
                      {trendDomains.map((domain, i) => (
                        <Line
                          key={domain}
                          type="monotone"
                          dataKey={domain}
                          stroke={CHART_COLORS[i % CHART_COLORS.length]}
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 5 }}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Position-change attribution */}
      <Card id="sov-competitor-movements" className="scroll-mt-4">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ArrowDownRight className="h-5 w-5 text-destructive" /> Competitor Movements
            </CardTitle>
            <CardDescription>
              Keywords where a competitor overtook us
              {movements?.fromDate && movements?.toDate
                ? ` · ${format(parseISO(movements.fromDate), "MMM d")} → ${format(parseISO(movements.toDate), "MMM d")}`
                : ""}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as "week" | "month")}>
              <SelectTrigger className="w-[120px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="week">Week</SelectItem>
                <SelectItem value="month">Month</SelectItem>
              </SelectContent>
            </Select>
            {(movements?.movements?.length ?? 0) > 0 && (
              <Button variant="outline" size="sm" onClick={handleExportMovements}>
                <Download className="h-4 w-4 mr-2" /> Export
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {movements?.byCompetitor && movements.byCompetitor.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {movements.byCompetitor.map((c) => (
                <Badge key={c.domain} variant="secondary" className="text-xs">
                  {c.label || c.domain}: {c.keywordsTaken} taken
                </Badge>
              ))}
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHeader label="Keyword" sortKey="keyword" activeKey={movementsSortKey} dir={movementsSortDir} onSort={movementsToggleSort} align="left" />
                <SortableHeader label="Our Prev" sortKey="ourPrev" activeKey={movementsSortKey} dir={movementsSortDir} onSort={movementsToggleSort} align="right" />
                <SortableHeader label="Our Now" sortKey="ourNow" activeKey={movementsSortKey} dir={movementsSortDir} onSort={movementsToggleSort} align="right" />
                <SortableHeader label="Δ" sortKey="delta" activeKey={movementsSortKey} dir={movementsSortDir} onSort={movementsToggleSort} align="right" />
                <SortableHeader label="Taken By" sortKey="takenBy" activeKey={movementsSortKey} dir={movementsSortDir} onSort={movementsToggleSort} align="left" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedMovements.length ? (
                sortedMovements.map((m, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium max-w-[220px] truncate">{m.keyword}</TableCell>
                    <TableCell className="text-right">{m.ourPreviousPosition ?? "—"}</TableCell>
                    <TableCell className="text-right">{m.ourCurrentPosition ?? "—"}</TableCell>
                    <TableCell className="text-right text-destructive">
                      {m.delta > 0 ? `+${m.delta}` : m.delta}
                    </TableCell>
                    <TableCell className="truncate max-w-[160px]">
                      {m.takenByLabel || m.takenByDomain || "—"}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-4 text-muted-foreground">
                    No competitor takeovers this {period}.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* SERP-feature ownership */}
      <Card id="sov-serp-features" className="scroll-mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5" /> SERP Feature Ownership
          </CardTitle>
          <CardDescription>
            Who owns SERP features across your priority keywords
            {features?.latestDate ? ` · ${format(parseISO(features.latestDate), "MMM d, yyyy")}` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {features?.rows?.length ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Badge className="text-xs">Us: {features.ownership.us}</Badge>
                <Badge variant="secondary" className="text-xs">Others: {features.ownership.other}</Badge>
                {features.ownership.byCompetitor.map((c) => (
                  <Badge key={c.domain} variant="outline" className="text-xs">
                    {c.domain}: {c.count}
                  </Badge>
                ))}
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <SortableHeader label="Keyword" sortKey="keyword" activeKey={featuresSortKey} dir={featuresSortDir} onSort={featuresToggleSort} align="left" />
                      {features.features.map((f) => (
                        <TableHead key={f} className="capitalize">
                          {f.replace(/_/g, " ")}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedFeatureRows.map((row, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium max-w-[200px] truncate">{row.keyword}</TableCell>
                        {features.features.map((f) => {
                          const owner = row.features[f];
                          const isUs = owner === sov?.domain || owner === website?.domain;
                          return (
                            <TableCell key={f}>
                              {owner ? (
                                <span className={isUs ? "text-primary font-medium" : "text-muted-foreground"}>
                                  {isUs ? "Us" : owner}
                                </span>
                              ) : (
                                <span className="text-muted-foreground/40">—</span>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">No SERP feature data yet.</p>
          )}
        </CardContent>
      </Card>

      <Card id="sov-keyword-rankings" className="scroll-mt-4">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-y-2 gap-4">
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5" />
              Keyword Rankings
            </CardTitle>
            <Button variant="outline" size="sm" onClick={handleExportRankings} disabled={isLoadingRankings || !rankings}>
              <Download className="h-4 w-4 mr-2" /> Export
            </Button>
          </div>
          <CardDescription>
            Where we rank vs each competitor on every priority keyword (raw DataForSEO data)
            {rankings?.latestDate
              ? ` · ${format(parseISO(rankings.latestDate), "MMM d, yyyy")}`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingRankings ? (
            <Skeleton className="h-[300px] w-full" />
          ) : rankings?.rows?.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableHeader label="Keyword" sortKey="keyword" activeKey={rankingsSortKey} dir={rankingsSortDir} onSort={rankingsToggleSort} align="left" />
                    {rankings.entities.map((e) => (
                      <TableHead
                        key={e.domain}
                        className={e.isUs ? "text-primary" : ""}
                      >
                        {e.isUs ? "Us" : e.label || e.domain}
                      </TableHead>
                    ))}
                    <SortableHeader label="Gap to best" sortKey="gap" activeKey={rankingsSortKey} dir={rankingsSortDir} onSort={rankingsToggleSort} align="left" />
                    <TableHead>SERP features</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedRankingRows.map((row) => {
                    const featureNames = Object.keys(row.features).filter(
                      (f) => row.features[f],
                    );
                    return (
                      <TableRow key={row.keywordId}>
                        <TableCell className="font-medium max-w-[220px] truncate">
                          {row.keyword}
                        </TableCell>
                        {rankings.entities.map((e) => {
                          const pos = row.positions[e.domain];
                          const isBest =
                            !e.isUs &&
                            row.bestCompetitor?.domain === e.domain;
                          return (
                            <TableCell key={e.domain}>
                              {pos != null ? (
                                <span
                                  className={
                                    e.isUs
                                      ? "font-semibold text-primary"
                                      : isBest
                                        ? "font-medium"
                                        : "text-muted-foreground"
                                  }
                                >
                                  #{pos}
                                </span>
                              ) : (
                                <span className="text-muted-foreground/40">—</span>
                              )}
                            </TableCell>
                          );
                        })}
                        <TableCell>
                          {row.gapToBestCompetitor == null ? (
                            <span className="text-muted-foreground/40">—</span>
                          ) : row.gapToBestCompetitor <= 0 ? (
                            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15">
                              Leading
                            </Badge>
                          ) : (
                            <span className="flex items-center gap-1 text-destructive text-sm font-medium">
                              <ArrowDownRight className="h-3.5 w-3.5" />+
                              {row.gapToBestCompetitor}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          {featureNames.length ? (
                            <div className="flex flex-wrap gap-1">
                              {featureNames.map((f) => {
                                const owner = row.features[f];
                                const isUs =
                                  owner === rankings.domain ||
                                  owner === website?.domain;
                                return (
                                  <Badge
                                    key={f}
                                    variant={isUs ? "default" : "outline"}
                                    className="text-[10px] capitalize"
                                  >
                                    {f.replace(/_/g, " ")}
                                    {isUs ? " ✓" : ""}
                                  </Badge>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No ranking data yet. Run a SERP scan to pull keyword positions.
            </p>
          )}
        </CardContent>
      </Card>

      <Card id="sov-keyword-breakdown" className="scroll-mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Swords className="h-5 w-5" />
            Competitor Keyword Breakdown
          </CardTitle>
          <CardDescription>
            For each competitor: every keyword they rank for, and every keyword they beat us on
            (or we're not ranking for at all)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingRankings ? (
            <Skeleton className="h-[300px] w-full" />
          ) : competitorBreakdown.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              Add a competitor above to see their keyword breakdown here.
            </p>
          ) : (
            <Tabs
              value={competitorTab}
              onValueChange={(v) => {
                setCompetitorTab(v);
                setCompetitorSearch("");
              }}
            >
              <TabsList className="flex-wrap h-auto justify-start gap-1">
                {competitorBreakdown.map(({ competitor, ranksFor, gaps }) => (
                  <TabsTrigger
                    key={competitor.id}
                    value={String(competitor.id)}
                    className="gap-1.5"
                  >
                    {competitor.label || competitor.domain}
                    {gaps.length > 0 && (
                      <Badge
                        variant="outline"
                        className="ml-1 h-4 px-1 text-[10px] border-destructive/40 text-destructive"
                      >
                        {gaps.length}
                      </Badge>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>

              {competitorBreakdown.map(({ competitor, ranksFor, gaps }) => (
                <TabsContent
                  key={competitor.id}
                  value={String(competitor.id)}
                  className="space-y-4 pt-4"
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-muted-foreground">Ranks for</p>
                      <p className="text-2xl font-semibold">{ranksFor.length}</p>
                      <p className="text-xs text-muted-foreground">tracked keywords</p>
                    </div>
                    <div className="rounded-lg border p-3 border-destructive/30 bg-destructive/5">
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <ShieldAlert className="h-3 w-3" /> Keywords we're missing / behind on
                      </p>
                      <p className="text-2xl font-semibold text-destructive">{gaps.length}</p>
                      <p className="text-xs text-muted-foreground">
                        {gaps.filter((g) => g.ourPosition == null).length} not ranking at all
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Trophy className="h-3 w-3" /> Best {competitor.label || competitor.domain} position
                      </p>
                      <p className="text-2xl font-semibold">
                        {ranksFor.length ? `#${ranksFor[0].theirPosition}` : "—"}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {ranksFor.length ? ranksFor[0].keyword : "no data"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
                    <div className="flex items-center gap-1 rounded-lg border p-1 w-fit">
                      <Button
                        size="sm"
                        variant={competitorView === "gaps" ? "default" : "ghost"}
                        className="h-7 text-xs"
                        onClick={() => setCompetitorView("gaps")}
                      >
                        Keywords we're missing ({gaps.length})
                      </Button>
                      <Button
                        size="sm"
                        variant={competitorView === "ranks_for" ? "default" : "ghost"}
                        className="h-7 text-xs"
                        onClick={() => setCompetitorView("ranks_for")}
                      >
                        All they rank for ({ranksFor.length})
                      </Button>
                      <Button
                        size="sm"
                        variant={competitorView === "full_profile" ? "default" : "ghost"}
                        className="h-7 text-xs gap-1"
                        onClick={() => setCompetitorView("full_profile")}
                      >
                        <Compass className="h-3 w-3" /> Full keyword profile
                        {keywordProfile && keywordProfile.keywordCount > 0
                          ? ` (${keywordProfile.keywordCount})`
                          : ""}
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          value={competitorSearch}
                          onChange={(e) => setCompetitorSearch(e.target.value)}
                          placeholder="Filter keywords…"
                          className="h-8 pl-7 text-xs w-full sm:w-[180px]"
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={
                          competitorView === "full_profile"
                            ? handleExportProfileKeywords
                            : handleExportCompetitorKeywords
                        }
                        disabled={
                          competitorView === "full_profile"
                            ? filteredProfileRows.length === 0
                            : filteredCompetitorRows.length === 0
                        }
                      >
                        <Download className="h-3.5 w-3.5 mr-1.5" /> Export
                      </Button>
                      <Button size="sm" variant="outline" className="h-8 text-xs" asChild>
                        <a
                          href={`https://${competitor.domain}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink className="h-3.5 w-3.5 mr-1.5" /> Visit site
                        </a>
                      </Button>
                    </div>
                  </div>

                  {competitorView === "full_profile" ? (
                    <div className="space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border p-3 bg-muted/30">
                        <div className="text-sm">
                          <p className="font-medium">
                            Full keyword profile — every keyword {competitor.label || competitor.domain}{" "}
                            ranks for, not just the ones we track
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {keywordProfile?.discoveredAt
                              ? `Last discovered ${format(parseISO(keywordProfile.discoveredAt), "MMM d, yyyy h:mm a")} · ${keywordProfile.keywordCount} keywords`
                              : keywordProfile?.dataForSeoConfigured === false
                                ? "DataForSEO is not configured — discovery is unavailable."
                                : "Not discovered yet — run discovery to pull their full ranked keyword list."}
                          </p>
                        </div>
                        {canEdit && (
                          <Button
                            size="sm"
                            className="h-8 text-xs shrink-0"
                            onClick={handleDiscoverKeywords}
                            disabled={
                              discoverKeywords.isPending ||
                              isLoadingKeywordProfile ||
                              keywordProfile?.dataForSeoConfigured === false
                            }
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 mr-1.5 ${discoverKeywords.isPending ? "animate-spin" : ""}`}
                            />
                            {discoverKeywords.isPending
                              ? "Discovering…"
                              : keywordProfile?.discoveredAt
                                ? "Re-discover keywords"
                                : "Discover keywords"}
                          </Button>
                        )}
                      </div>

                      {isLoadingKeywordProfile ? (
                        <Skeleton className="h-[200px] w-full" />
                      ) : filteredProfileRows.length ? (
                        <div className="overflow-x-auto rounded-lg border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                {canEdit && <TableHead className="w-10" />}
                                <TableHead>Keyword</TableHead>
                                <TableHead>Position</TableHead>
                                <TableHead>Search Volume</TableHead>
                                <TableHead>CPC</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead>URL</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {filteredProfileRows.map((row) => {
                                const isAlreadyTracked = row.isTracked || existingKeywords.has(row.keyword.toLowerCase());
                                const isPending = addingKeywords.has(row.keyword.toLowerCase());
                                return (
                                <TableRow key={row.keyword}>
                                  {canEdit && (
                                    <TableCell>
                                      {isAlreadyTracked ? (
                                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                                      ) : (
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          className="h-7 w-7 text-primary hover:bg-primary/10"
                                          title="Add to Priority Keywords"
                                          disabled={isPending}
                                          onClick={() => handleAddKeyword(row.keyword, "manual")}
                                        >
                                          {isPending ? (
                                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                          ) : (
                                            <Plus className="h-3.5 w-3.5" />
                                          )}
                                        </Button>
                                      )}
                                    </TableCell>
                                  )}
                                  <TableCell className="font-medium max-w-[240px] truncate">
                                    {row.keyword}
                                  </TableCell>
                                  <TableCell className="font-semibold">
                                    {row.position != null ? `#${row.position}` : "—"}
                                  </TableCell>
                                  <TableCell>{row.searchVolume ?? "—"}</TableCell>
                                  <TableCell>
                                    {row.cpc != null ? `$${row.cpc.toFixed(2)}` : "—"}
                                  </TableCell>
                                  <TableCell>
                                    {isAlreadyTracked ? (
                                      <Badge variant="outline" className="text-[10px]">
                                        Tracked
                                      </Badge>
                                    ) : (
                                      <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 text-[10px]">
                                        Gap opportunity
                                      </Badge>
                                    )}
                                  </TableCell>
                                  <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                                    {row.url ?? "—"}
                                  </TableCell>
                                </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground py-8 text-center">
                          {keywordProfile?.discoveredAt
                            ? "No keywords matched your filter."
                            : keywordProfile?.dataForSeoConfigured === false
                              ? "Connect DataForSEO to enable keyword discovery."
                              : "No discovery run yet for this competitor."}
                        </p>
                      )}
                    </div>
                  ) : filteredCompetitorRows.length ? (
                    <div className="overflow-x-auto rounded-lg border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {canEdit && <TableHead className="w-10" />}
                            <TableHead>Keyword</TableHead>
                            <TableHead>{competitor.label || competitor.domain}</TableHead>
                            <TableHead>Us</TableHead>
                            <TableHead>Gap</TableHead>
                            <TableHead>SERP features they hold</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredCompetitorRows.map((row) => {
                            const isAlreadyTracked = existingKeywords.has(row.keyword.toLowerCase());
                            const isPending = addingKeywords.has(row.keyword.toLowerCase());
                            return (
                            <TableRow key={row.keywordId}>
                              {canEdit && (
                                <TableCell>
                                  {isAlreadyTracked ? (
                                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                                  ) : (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-primary hover:bg-primary/10"
                                      title="Add to Priority Keywords"
                                      disabled={isPending}
                                      onClick={() => handleAddKeyword(row.keyword, "manual")}
                                    >
                                      {isPending ? (
                                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Plus className="h-3.5 w-3.5" />
                                      )}
                                    </Button>
                                  )}
                                </TableCell>
                              )}
                              <TableCell className="font-medium max-w-[240px] truncate">
                                {row.keyword}
                              </TableCell>
                              <TableCell className="font-semibold">
                                #{row.theirPosition}
                              </TableCell>
                              <TableCell>
                                {row.ourPosition != null ? (
                                  <span className="text-primary font-medium">#{row.ourPosition}</span>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] border-destructive/40 text-destructive"
                                  >
                                    Not ranking
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                {row.delta == null ? (
                                  <span className="text-muted-foreground/40">—</span>
                                ) : row.delta <= 0 ? (
                                  <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15">
                                    We lead
                                  </Badge>
                                ) : (
                                  <span className="flex items-center gap-1 text-destructive text-sm font-medium">
                                    <ArrowDownRight className="h-3.5 w-3.5" />+{row.delta}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>
                                {row.features.length ? (
                                  <div className="flex flex-wrap gap-1">
                                    {row.features.map((f) => (
                                      <Badge key={f} variant="outline" className="text-[10px] capitalize">
                                        {f.replace(/_/g, " ")}
                                      </Badge>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-muted-foreground/40">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground py-8 text-center">
                      {competitorView === "gaps"
                        ? "No gaps found — we match or beat this competitor on every tracked keyword."
                        : "No ranking data for this competitor yet. Run a SERP scan to pull positions."}
                    </p>
                  )}

                  {/* ── Strategy Notes & Instructions ───────────────────── */}
                  <div className="mt-6 rounded-lg border border-dashed border-muted-foreground/30 bg-muted/20 p-4 space-y-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <NotebookPen className="h-4 w-4 text-muted-foreground" />
                      Strategy Notes &amp; Instructions
                      {competitorStrategyNotes?.updatedAt && (
                        <span className="ml-auto text-[11px] text-muted-foreground font-normal">
                          Saved {format(parseISO(competitorStrategyNotes.updatedAt), "MMM d, yyyy")}
                        </span>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                          Strategy Notes
                        </label>
                        <Textarea
                          placeholder="What's the plan for this competitor? Key observations, tactics, priority areas…"
                          value={strategyDraftNotes}
                          onChange={(e) => setStrategyDraftNotes(e.target.value)}
                          rows={4}
                          className="resize-none text-sm bg-background"
                          disabled={!canEdit}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                          Instructions &amp; Who to Send To
                        </label>
                        <Textarea
                          placeholder="Who should act on this strategy? What do you want them to do? e.g. 'Send to the SEO team — focus on closing the featured-snippet gap for golf cart keywords'…"
                          value={strategyDraftInstructions}
                          onChange={(e) => setStrategyDraftInstructions(e.target.value)}
                          rows={4}
                          className="resize-none text-sm bg-background"
                          disabled={!canEdit}
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex items-center gap-2 flex-1">
                        <UserCheck className="h-4 w-4 text-muted-foreground shrink-0" />
                        <Select
                          value={strategyDraftAssigneeId}
                          onValueChange={setStrategyDraftAssigneeId}
                          disabled={!canEdit}
                        >
                          <SelectTrigger className="h-8 text-sm w-full max-w-xs">
                            <SelectValue placeholder="Assign to team member…" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {allUsers?.map((u) => (
                              <SelectItem key={u.id} value={String(u.id)}>
                                {u.name ?? u.email}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {competitorStrategyNotes?.assignedToName && (
                          <span className="text-xs text-muted-foreground">
                            Currently: <span className="font-medium text-foreground">{competitorStrategyNotes.assignedToName}</span>
                          </span>
                        )}
                      </div>
                      {canEdit && (
                        <Button
                          size="sm"
                          onClick={handleSaveStrategyNotes}
                          disabled={upsertStrategyNotes.isPending}
                          className="shrink-0"
                        >
                          {upsertStrategyNotes.isPending ? (
                            <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5 mr-1.5" />
                          )}
                          Save notes
                        </Button>
                      )}
                    </div>
                  </div>
                </TabsContent>
              ))}
            </Tabs>
          )}
        </CardContent>
      </Card>

      <Card id="sov-ai-recommendations" className="scroll-mt-4 border-primary/20 bg-primary/5">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-xl flex items-center gap-2">
              <Sparkles className="h-6 w-6 text-primary" />
              AI Recommendations to Outrank
            </CardTitle>
            <CardDescription>
              Claude analyzes the ranking data above and proposes per-keyword plays to
              move us up
              {recommendations?.run?.createdAt
                ? ` · last run ${format(parseISO(recommendations.run.createdAt), "MMM d, yyyy h:mm a")}`
                : ""}
            </CardDescription>
            {recommendations?.run?.contextSummary && (
              <p className="text-xs text-muted-foreground" data-testid="text-run-context-summary">
                Generated using{" "}
                {recommendations.run.contextSummary.focusKeywords} focus keyword
                {recommendations.run.contextSummary.focusKeywords === 1 ? "" : "s"},{" "}
                {recommendations.run.contextSummary.declinedPlays} declined play
                {recommendations.run.contextSummary.declinedPlays === 1 ? "" : "s"},{" "}
                {recommendations.run.contextSummary.completedSteps} completed task
                {recommendations.run.contextSummary.completedSteps === 1 ? "" : "s"}
                {recommendations.run.contextSummary.hasStrategyNotes
                  ? ", and your team's strategy notes"
                  : " — no strategy notes were saved at the time"}
                .
              </p>
            )}
          </div>
          {canEdit && (
            <Button
              size="sm"
              onClick={handleGenerateReco}
              disabled={generateReco.isPending}
            >
              {generateReco.isPending ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4" />
              )}
              {recommendations?.recommendations?.length ? "Regenerate" : "Generate"}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {recommendations?.recommendations?.length ? (
            <div className="space-y-4">
              {recommendations.recommendations.map((rec, idx) => {
                const prevType = recommendations.recommendations[idx - 1]?.recommendationType;
                const isFirstSnippet =
                  rec.recommendationType === "featured_snippet" &&
                  prevType !== "featured_snippet";
                const isFirstAiOverview =
                  rec.recommendationType === "ai_overview" &&
                  prevType !== "ai_overview";
                const cardClass =
                  rec.recommendationType === "featured_snippet"
                    ? "bg-amber-500/5 border-amber-500/20"
                    : rec.recommendationType === "ai_overview"
                      ? "bg-violet-500/5 border-violet-500/20"
                      : "bg-card border-border";
                return (
                  <div key={rec.id}>
                    {isFirstSnippet && (
                      <div className="space-y-2 border-t pt-5 mt-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Target className="h-4 w-4 text-amber-500 shrink-0" />
                          <span className="text-sm font-semibold">Featured Snippet Opportunities</span>
                          <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600">
                            Position 0
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          These strategies target the Google featured snippet — the highlighted answer box shown above all organic results. Apply the steps below to restructure your content and capture position 0.
                        </p>
                      </div>
                    )}
                    {isFirstAiOverview && (
                      <div className="space-y-2 border-t pt-5 mt-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <BrainCircuit className="h-4 w-4 text-violet-500 shrink-0" />
                          <span className="text-sm font-semibold">AI Overview Opportunities</span>
                          <Badge variant="outline" className="text-[10px] border-violet-500/40 text-violet-600">
                            AI Overview
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          These strategies target Google's AI Overview — the AI-generated answer block shown above all organic results. Apply the steps below to earn citations and appear in the AI-generated summary for these keywords.
                        </p>
                      </div>
                    )}
                    <Card className={cardClass}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-semibold text-base">{rec.keyword}</h4>
                          <Badge
                            variant={
                              rec.priority === "high"
                                ? "destructive"
                                : rec.priority === "medium"
                                  ? "default"
                                  : "secondary"
                            }
                            className="capitalize text-[10px]"
                          >
                            {rec.priority} priority
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-muted-foreground">
                          <span>
                            Us:{" "}
                            {rec.ourPosition != null ? (
                              <span className="font-medium text-foreground">
                                #{rec.ourPosition}
                              </span>
                            ) : (
                              "unranked"
                            )}
                          </span>
                          {rec.targetCompetitorDomain && (
                            <span>
                              Target: {rec.targetCompetitorDomain}
                              {rec.targetCompetitorPosition != null
                                ? ` (#${rec.targetCompetitorPosition})`
                                : ""}
                            </span>
                          )}
                        </div>
                      </div>
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => handleDismissRec(rec.id)}
                        >
                          <X className="h-3.5 w-3.5 mr-1" />
                          Dismiss
                        </Button>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{rec.summary}</p>
                    {(rec.targetPageUrl || rec.suggestedTitle) && (
                      <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Page to update
                          </div>
                          {canEdit && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-5 text-[10px] px-1.5 text-muted-foreground hover:text-primary"
                              onClick={() => handleChangeUrl(rec.id, rec.targetPageUrl ?? null)}
                            >
                              <Link2 className="h-3 w-3 mr-1" />
                              Change URL
                            </Button>
                          )}
                        </div>
                        {rec.targetPageUrl ? (
                          <a
                            href={rec.targetPageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 text-sm font-medium text-primary hover:underline break-all"
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            {rec.targetPageUrl}
                          </a>
                        ) : (
                          <div className="text-sm font-medium">
                            New page recommended (no existing match)
                          </div>
                        )}
                        {rec.suggestedTitle && (
                          <div className="text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">Suggested title:</span>{" "}
                            {rec.suggestedTitle}
                          </div>
                        )}
                      </div>
                    )}
                    {rec.actionPlan.length > 0 && (
                      <div>
                        <h5 className="text-xs font-semibold mb-2 uppercase tracking-wider text-muted-foreground">
                          Action plan
                        </h5>
                        <ol className="space-y-2">
                          {rec.actionPlan.map((step, idx) => {
                            if (dismissedSteps.has(`${rec.id}:${idx}`)) return null;
                            return (
                              <li
                                key={idx}
                                className={`flex items-start justify-between gap-3 rounded-md border p-2.5 text-sm ${
                                  step.completed
                                    ? "border-primary/40 bg-primary/5"
                                    : "border-border"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-medium">{idx + 1}.</span>
                                    <Badge
                                      variant={
                                        step.actionType === "create"
                                          ? "default"
                                          : "secondary"
                                      }
                                      className="text-[10px] uppercase tracking-wider"
                                    >
                                      {step.actionType === "create" ? "Create" : "Update"}
                                    </Badge>
                                    <span className="font-medium">{step.step}</span>
                                  </div>
                                  {step.detail && (
                                    <p className="mt-1 text-muted-foreground">{step.detail}</p>
                                  )}
                                  {step.expectedImpact && (
                                    <div className="mt-1 inline-block rounded bg-muted/50 p-1.5 text-xs text-muted-foreground">
                                      <span className="font-medium">Impact:</span>{" "}
                                      {step.expectedImpact}
                                    </div>
                                  )}
                                  {step.completed && (
                                    <div className="mt-1.5 flex items-center gap-1 text-xs text-primary">
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>
                                        Completed
                                        {step.completedBy ? ` by ${step.completedBy}` : ""}
                                        {step.completedAt
                                          ? ` on ${format(parseISO(step.completedAt), "MMM d, yyyy 'at' h:mm a")}`
                                          : ""}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                                  <Checkbox
                                    checked={step.completed}
                                    disabled={
                                      !canEdit ||
                                      completeStep.isPending ||
                                      uncompleteStep.isPending
                                    }
                                    onCheckedChange={() =>
                                      toggleStep(rec.id, idx, step.completed)
                                    }
                                    aria-label={
                                      step.completed
                                        ? "Mark step incomplete"
                                        : "Mark step complete"
                                    }
                                  />
                                  <span className="text-[10px] text-muted-foreground">
                                    {step.completed ? "Done" : "Done?"}
                                  </span>
                                  {canEdit && !step.completed && (
                                    <button
                                      type="button"
                                      onClick={() => handleDismissStep(rec.id, idx)}
                                      className="text-[10px] text-muted-foreground/50 hover:text-muted-foreground mt-0.5 leading-none"
                                    >
                                      Dismiss
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    )}
                  </CardContent>
                </Card>
                  </div>
                );
              })}
            </div>
          ) : generateReco.isPending ? (
            <div className="text-center py-8 text-muted-foreground">
              <RefreshCw className="h-12 w-12 mx-auto mb-3 opacity-30 animate-spin" />
              <p className="text-sm font-medium text-foreground">
                Claude is analyzing your rankings…
              </p>
              <p className="text-sm mt-1">
                This usually takes a minute or two. Keep this page open — recommendations will
                appear here when it finishes.
              </p>
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <Sparkles className="h-12 w-12 mx-auto mb-3 opacity-20" />
              <p className="text-sm">
                No recommendations yet.{" "}
                {canEdit
                  ? "Run a SERP scan first, then generate recommendations."
                  : "Ask an analyst to generate recommendations."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {strategyNotes?.markdown && (
        <Card id="sov-strategy-notes" className="scroll-mt-4 border-muted">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="h-5 w-5 text-muted-foreground" />
                  Strategy Notes
                </CardTitle>
                <CardDescription>
                  Completed tasks, focus keywords, declined recommendations, and analysis context — fed into every AI generation for this site
                </CardDescription>
              </div>
              <div className="flex gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(strategyNotes.markdown);
                    toast({ title: "Copied to clipboard" });
                  }}
                >
                  <Copy className="h-3.5 w-3.5 mr-1.5" />
                  Copy
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const blob = new Blob([strategyNotes.markdown], { type: "text/markdown" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${assetFileName(website?.domain, "seo-strategy", id)}.md`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                  Download .md
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap font-mono text-xs text-muted-foreground bg-muted/40 rounded-md p-4 overflow-auto max-h-96 leading-relaxed">
              {strategyNotes.markdown}
            </pre>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={dismissingRecId != null}
        onOpenChange={(open) => {
          if (!open) {
            setDismissingRecId(null);
            setDismissReason("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Dismiss recommendation</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-sm text-muted-foreground">
              Tell the AI why this approach doesn&apos;t work. The keyword will still be targeted — Claude will propose a different strategy that respects your reason.
            </p>
            <Textarea
              placeholder="e.g. We don't want a product page for this keyword — it needs long-form content…"
              value={dismissReason}
              onChange={(e) => setDismissReason(e.target.value)}
              rows={3}
              className="resize-none"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDismissingRecId(null);
                setDismissReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!dismissReason.trim() || declineRec.isPending}
              onClick={handleDismissConfirm}
            >
              {declineRec.isPending ? "Dismissing…" : "Dismiss & log"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={changeUrlRecId != null}
        onOpenChange={(open) => {
          if (!open) {
            setChangeUrlRecId(null);
            setChangeUrlValue("");
            setChangeUrlFocusKeyword("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Change target URL</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Target URL</label>
              <Input
                placeholder="https://example.com/page-to-optimize"
                value={changeUrlValue}
                onChange={(e) => setChangeUrlValue(e.target.value)}
                list="pages-datalist"
              />
              <datalist id="pages-datalist">
                {focusKeywords?.map((fk) => (
                  <option key={fk.url} value={fk.url} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">
                Paste the page on this site the AI should target for this recommendation.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">
                Lock focus keyword for this URL{" "}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Input
                placeholder="e.g. golf cart accessories"
                value={changeUrlFocusKeyword}
                onChange={(e) => setChangeUrlFocusKeyword(e.target.value)}
                list="priority-kw-datalist"
              />
              <datalist id="priority-kw-datalist">
                {keywords?.map((kw) => (
                  <option key={kw.id} value={kw.keyword} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">
                Locks this keyword to the URL so future AI generations always use this page for that term.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setChangeUrlRecId(null);
                setChangeUrlValue("");
                setChangeUrlFocusKeyword("");
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={updateUrl.isPending || setFocusKeywordMutation.isPending}
              onClick={handleChangeUrlConfirm}
            >
              {updateUrl.isPending || setFocusKeywordMutation.isPending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmScanOpen} onOpenChange={setConfirmScanOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Run a SERP scan now?</AlertDialogTitle>
            <AlertDialogDescription>
              This will query {keywordCount} keyword{keywordCount === 1 ? "" : "s"} via DataForSEO at
              ${costPerQuery.toFixed(4)}/keyword, costing approximately{" "}
              <span className="font-semibold text-foreground">
                ${scanCostEstimate.toFixed(4)}
              </span>{" "}
              this run. Actual cost is recorded after the scan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmScan}>Run scan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={discoverConfirmOpen} onOpenChange={setDiscoverConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Discover full keyword profile for{" "}
              {activeCompetitorBreakdown?.competitor.label ||
                activeCompetitorBreakdown?.competitor.domain}
              ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This queries DataForSEO Labs for every keyword this competitor ranks for (up to{" "}
              {keywordProfile?.defaultLimit ?? 250} results), not just the ones you track. Estimated
              cost is{" "}
              <span className="font-semibold text-foreground">
                ${(keywordProfile?.estimatedCostUsd ?? 0.035).toFixed(3)}
              </span>{" "}
              (${(keywordProfile?.taskCostUsd ?? 0.01).toFixed(3)} base +{" "}
              ${(keywordProfile?.perResultCostUsd ?? 0.0001).toFixed(4)}/keyword). Actual cost is
              recorded after the run.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDiscoverKeywords}>Discover keywords</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingSchedule !== null}
        onOpenChange={(open) => !open && setPendingSchedule(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enable {pendingSchedule} auto-scans?</AlertDialogTitle>
            <AlertDialogDescription>
              Scanning {keywordCount} keyword{keywordCount === 1 ? "" : "s"} {pendingSchedule} at
              ${costPerQuery.toFixed(4)}/keyword is an estimated{" "}
              <span className="font-semibold text-foreground">
                ${scheduleMonthlyEstimate.toFixed(2)}/month
              </span>{" "}
              in recurring DataForSEO spend. You can turn this off anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSchedule}>
              Enable schedule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk Import Dialog */}
      <Dialog open={bulkImportOpen} onOpenChange={setBulkImportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-primary" /> Bulk Import Keywords
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Paste your keywords below — one per line, or comma-separated. Duplicates are automatically skipped. Up to 10,000 keywords per import.
            </p>
            <Textarea
              rows={12}
              placeholder={"golf cart dealer NJ\nbest golf carts near me\nelectric golf carts for sale\n..."}
              value={bulkImportText}
              onChange={(e) => setBulkImportText(e.target.value)}
              className="font-mono text-sm"
            />
            {bulkImportText.trim() && (() => {
              const kwCount = bulkImportText.split(/[\n,]+/).map((k) => k.trim()).filter(Boolean).length;
              const overLimit = kwCount > 10000;
              return (
                <p className={`text-xs ${overLimit ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                  {kwCount.toLocaleString()} keyword{kwCount !== 1 ? "s" : ""} detected
                  {overLimit && ` — please trim to 10,000 or fewer`}
                </p>
              );
            })()}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setBulkImportOpen(false); setBulkImportText(""); }}>
              Cancel
            </Button>
            <Button
              onClick={handleBulkImport}
              disabled={
                !bulkImportText.trim() ||
                bulkAddKeywords.isPending ||
                bulkImportText.split(/[\n,]+/).map((k) => k.trim()).filter(Boolean).length > 10000
              }
            >
              {bulkAddKeywords.isPending ? "Importing…" : "Import Keywords"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
