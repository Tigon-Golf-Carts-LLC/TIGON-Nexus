import { useMemo, useState } from "react";
import {
  useListPosts,
  getListPostsQueryKey,
  useListMedia,
  getListMediaQueryKey,
  useCreatePost,
  useUpdatePost,
  useDeletePost,
  useUpdatePostStatus,
  usePublishPost,
  useCreateMedia,
  useDeleteMedia,
  useAiAssist,
  useGetMe,
  useGetAttribution,
  getGetAttributionQueryKey,
  useListWebsites,
  type SocialPost,
  type MediaAsset,
  type Website,
  type CreateSocialPostTargetInput,
  type PostAttributionEntry,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import {
  Send,
  Plus,
  Sparkles,
  Trash2,
  CheckCircle2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Film,
  Link2 as LinkIcon,
  Globe,
  Check,
  ChevronsUpDown,
  Eye,
  MousePointerClick,
  Heart,
  BarChart3,
} from "lucide-react";
import { SiMeta, SiX, SiYoutube } from "react-icons/si";
import { FaLinkedin } from "react-icons/fa6";
import { format, parseISO } from "date-fns";
import { Link } from "wouter";
import { websitePath } from "@/lib/websiteSlug";

// ─── Platform config ───────────────────────────────────────────────────────
const PLATFORMS = [
  { id: "meta", name: "Meta", icon: SiMeta, color: "#0866FF", charLimit: 63206 },
  { id: "x", name: "X", icon: SiX, color: "currentColor", charLimit: 280 },
  { id: "linkedin", name: "LinkedIn", icon: FaLinkedin, color: "#0A66C2", charLimit: 3000 },
  { id: "youtube", name: "YouTube", icon: SiYoutube, color: "#FF0000", charLimit: 5000 },
] as const;

type PlatformId = (typeof PLATFORMS)[number]["id"];

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-muted text-muted-foreground border-border",
  approved: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  scheduled: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  published: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  failed: "bg-destructive/15 text-destructive border-destructive/30",
};

// ─── Composer state ────────────────────────────────────────────────────────
interface ComposerState {
  id?: number;
  websiteId: number | null;
  title: string;
  body: string;
  scheduledFor: string;
  selectedPlatforms: PlatformId[];
  overrides: Record<string, string>;
  mediaUrls: string[];
  utmEnabled: boolean;
  utmCampaign: string;
  landingUrl: string;
}

const EMPTY_COMPOSER: ComposerState = {
  websiteId: null,
  title: "",
  body: "",
  scheduledFor: "",
  selectedPlatforms: ["meta"],
  overrides: {},
  mediaUrls: [],
  utmEnabled: true,
  utmCampaign: "",
  landingUrl: "",
};

// ─── Small reusable atoms ──────────────────────────────────────────────────
function PlatformIcon({ id, className }: { id: string; className?: string }) {
  const p = PLATFORMS.find((x) => x.id === id);
  if (!p) return null;
  const Icon = p.icon;
  return (
    <Icon
      className={className}
      style={p.color !== "currentColor" ? { color: p.color } : undefined}
    />
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={`capitalize text-xs ${STATUS_STYLES[status] ?? ""}`}>
      {status}
    </Badge>
  );
}

// Searchable asset combobox (handles 400+ sites gracefully)
function AssetCombobox({
  websites,
  value,
  onChange,
  placeholder = "All assets",
  showAll = true,
}: {
  websites: Website[];
  value: number | null;
  onChange: (id: number | null) => void;
  placeholder?: string;
  showAll?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = websites.find((w) => w.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full sm:w-64 justify-between font-normal"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="truncate">
              {selected
                ? selected.displayName ?? selected.domain
                : placeholder}
            </span>
          </span>
          <ChevronsUpDown className="h-4 w-4 text-muted-foreground shrink-0 ml-1" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search assets…" />
          <CommandList>
            <CommandEmpty>No asset found.</CommandEmpty>
            <CommandGroup>
              {showAll && (
                <CommandItem
                  value="__all__"
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <Check className={`mr-2 h-4 w-4 ${value === null ? "opacity-100" : "opacity-0"}`} />
                  All assets
                </CommandItem>
              )}
              {websites.map((w) => (
                <CommandItem
                  key={w.id}
                  value={`${w.displayName ?? ""} ${w.domain}`}
                  onSelect={() => {
                    onChange(w.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={`mr-2 h-4 w-4 ${value === w.id ? "opacity-100" : "opacity-0"}`}
                  />
                  <span className="truncate">{w.displayName ?? w.domain}</span>
                  <span className="ml-auto text-xs text-muted-foreground truncate max-w-24">
                    {w.domain}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ─── Main page ─────────────────────────────────────────────────────────────
export default function Publisher() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const canPublish = me?.role === "admin" || me?.role === "publisher";

  const { data: websites = [] } = useListWebsites();
  const { data: media = [] } = useListMedia();
  const { data: attribution } = useGetAttribution({ period: "all" });

  // ── Filters ──
  const [assetFilter, setAssetFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const { data: posts = [], isLoading } = useListPosts(
    assetFilter != null
      ? { websiteId: assetFilter, ...(statusFilter !== "all" ? { status: statusFilter as never } : {}) }
      : statusFilter !== "all"
        ? { status: statusFilter as never }
        : undefined,
  );

  const attributionByPost = useMemo(() => {
    const map = new Map<number, PostAttributionEntry>();
    for (const entry of attribution?.topPosts ?? []) {
      map.set(entry.postId, entry);
    }
    return map;
  }, [attribution]);

  // ── Composer ──
  const [composerOpen, setComposerOpen] = useState(false);
  const [composer, setComposer] = useState<ComposerState>(EMPTY_COMPOSER);

  const invalidatePosts = () => {
    queryClient.invalidateQueries({ queryKey: getListPostsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetAttributionQueryKey() });
  };
  const invalidateMedia = () => queryClient.invalidateQueries({ queryKey: getListMediaQueryKey() });

  const createPost = useCreatePost();
  const updatePost = useUpdatePost();
  const deletePost = useDeletePost();
  const updateStatus = useUpdatePostStatus();
  const publishPost = usePublishPost();
  const aiAssist = useAiAssist();

  function openNew() {
    setComposer({ ...EMPTY_COMPOSER, websiteId: assetFilter });
    setComposerOpen(true);
  }

  function openEdit(post: SocialPost) {
    setComposer({
      id: post.id,
      websiteId: post.websiteId ?? null,
      title: post.title,
      body: post.body,
      scheduledFor: post.scheduledFor ? post.scheduledFor.slice(0, 16) : "",
      selectedPlatforms: post.targets.map((t) => t.platform as PlatformId),
      overrides: Object.fromEntries(
        post.targets.filter((t) => t.content).map((t) => [t.platform, t.content as string]),
      ),
      mediaUrls: post.mediaUrls,
      utmEnabled: post.utmEnabled ?? true,
      utmCampaign: post.utmCampaign ?? "",
      landingUrl: post.landingUrl ?? "",
    });
    setComposerOpen(true);
  }

  function togglePlatform(id: PlatformId) {
    setComposer((c) => ({
      ...c,
      selectedPlatforms: c.selectedPlatforms.includes(id)
        ? c.selectedPlatforms.filter((p) => p !== id)
        : [...c.selectedPlatforms, id],
    }));
  }

  function buildTargets(): CreateSocialPostTargetInput[] {
    return composer.selectedPlatforms.map((p) => ({
      platform: p,
      content: composer.overrides[p]?.trim() ? composer.overrides[p] : null,
    }));
  }

  function handleAiAssist() {
    if (!composer.body.trim() && !composer.title.trim()) {
      toast({ title: "Add a topic first", variant: "destructive" });
      return;
    }
    if (composer.selectedPlatforms.length === 0) {
      toast({ title: "Select at least one platform", variant: "destructive" });
      return;
    }
    aiAssist.mutate(
      { data: { topic: composer.body.trim() || composer.title.trim(), platforms: composer.selectedPlatforms } },
      {
        onSuccess: (res) => {
          setComposer((c) => ({
            ...c,
            overrides: {
              ...c.overrides,
              ...Object.fromEntries(res.variations.map((v) => [v.platform, v.content])),
            },
          }));
          toast({ title: `AI generated ${res.variations.length} platform variations` });
        },
        onError: () => toast({ title: "AI assist failed", variant: "destructive" }),
      },
    );
  }

  function handleSave(status?: "draft" | "approved") {
    if (!composer.title.trim() || !composer.body.trim()) {
      toast({ title: "Title and body are required", variant: "destructive" });
      return;
    }
    if (composer.selectedPlatforms.length === 0) {
      toast({ title: "Select at least one platform", variant: "destructive" });
      return;
    }
    const scheduledFor = composer.scheduledFor
      ? new Date(composer.scheduledFor).toISOString()
      : null;
    const payload = {
      title: composer.title,
      body: composer.body,
      websiteId: composer.websiteId,
      scheduledFor,
      mediaUrls: composer.mediaUrls,
      utmEnabled: composer.utmEnabled,
      utmCampaign: composer.utmCampaign.trim() || null,
      landingUrl: composer.landingUrl.trim() || null,
      targets: buildTargets(),
    };

    if (composer.id) {
      updatePost.mutate(
        { postId: composer.id, data: payload },
        {
          onSuccess: () => { invalidatePosts(); setComposerOpen(false); toast({ title: "Post updated" }); },
          onError: () => toast({ title: "Update failed", variant: "destructive" }),
        },
      );
    } else {
      createPost.mutate(
        { data: { ...payload, status: status ?? "draft" } },
        {
          onSuccess: () => { invalidatePosts(); setComposerOpen(false); toast({ title: "Post created" }); },
          onError: () => toast({ title: "Create failed", variant: "destructive" }),
        },
      );
    }
  }

  function transition(post: SocialPost, status: "draft" | "approved" | "scheduled") {
    updateStatus.mutate(
      { postId: post.id, data: { status, scheduledFor: post.scheduledFor ?? null } },
      {
        onSuccess: () => { invalidatePosts(); toast({ title: `Moved to ${status}` }); },
        onError: () => toast({ title: "Status change failed", variant: "destructive" }),
      },
    );
  }

  function publishNow(post: SocialPost) {
    publishPost.mutate(
      { postId: post.id },
      {
        onSuccess: () => { invalidatePosts(); toast({ title: "Published!" }); },
        onError: () => toast({ title: "Publish failed", variant: "destructive" }),
      },
    );
  }

  function removePost(post: SocialPost) {
    if (!confirm(`Delete "${post.title}"?`)) return;
    deletePost.mutate(
      { postId: post.id },
      { onSuccess: () => { invalidatePosts(); toast({ title: "Deleted" }); } },
    );
  }

  // ── Stats summary ──
  const statsByStatus = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of posts) counts[p.status] = (counts[p.status] ?? 0) + 1;
    return counts;
  }, [posts]);

  const selectedAsset = websites.find((w) => w.id === assetFilter);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Send className="h-7 w-7 text-primary" /> Publisher
          </h1>
          <p className="text-muted-foreground mt-1">
            Compose once, customize per platform, schedule, and track engagement.
          </p>
        </div>
        {canPublish && (
          <Button onClick={openNew} size="lg">
            <Plus className="h-4 w-4 mr-2" /> New Post
          </Button>
        )}
      </div>

      {/* Asset picker + status filter */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
        <AssetCombobox
          websites={websites}
          value={assetFilter}
          onChange={setAssetFilter}
          placeholder="All assets"
        />
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="scheduled">Scheduled</SelectItem>
            <SelectItem value="published">Published</SelectItem>
          </SelectContent>
        </Select>
        {assetFilter !== null && (
          <Button variant="ghost" size="sm" onClick={() => setAssetFilter(null)}>
            Clear filter
          </Button>
        )}
      </div>

      {/* Asset context banner */}
      {selectedAsset && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Globe className="h-5 w-5 text-primary" />
              <div>
                <div className="font-semibold">
                  {selectedAsset.displayName ?? selectedAsset.domain}
                </div>
                <div className="text-xs text-muted-foreground">{selectedAsset.domain}</div>
              </div>
            </div>
            <div className="flex items-center gap-4 text-sm">
              <span className="text-muted-foreground">
                <span className="font-semibold text-foreground">{posts.length}</span> post{posts.length !== 1 ? "s" : ""}
              </span>
              {Object.entries(statsByStatus).map(([s, n]) => (
                <Badge key={s} variant="outline" className={`capitalize text-xs ${STATUS_STYLES[s] ?? ""}`}>
                  {n} {s}
                </Badge>
              ))}
            </div>
            <Link href={websitePath(selectedAsset.id, selectedAsset.domain)}>
              <Button variant="outline" size="sm">View asset</Button>
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Main tabs */}
      <Tabs defaultValue="queue">
        <TabsList>
          <TabsTrigger value="queue">
            Queue {posts.length > 0 && <span className="ml-1.5 text-xs opacity-60">({posts.length})</span>}
          </TabsTrigger>
          <TabsTrigger value="calendar">Calendar</TabsTrigger>
          <TabsTrigger value="media">Media Library</TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="space-y-3 mt-4">
          {isLoading ? (
            Array(3).fill(0).map((_, i) => <Skeleton key={i} className="h-36 w-full" />)
          ) : posts.length === 0 ? (
            <Card className="border-dashed bg-muted/20">
              <CardContent className="py-16 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto">
                  <Send className="h-5 w-5 text-muted-foreground" />
                </div>
                <h3 className="font-medium">No posts yet</h3>
                <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                  {assetFilter
                    ? `No posts for ${selectedAsset?.displayName ?? selectedAsset?.domain}. Create one to get started.`
                    : "Create your first post and pick which asset it belongs to."}
                </p>
                {canPublish && (
                  <Button onClick={openNew} className="mt-2">
                    <Plus className="h-4 w-4 mr-2" /> New Post
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                attribution={attributionByPost.get(post.id)}
                canPublish={canPublish}
                onEdit={() => openEdit(post)}
                onApprove={() => transition(post, "approved")}
                onSchedule={() => transition(post, "scheduled")}
                onPublish={() => publishNow(post)}
                onDelete={() => removePost(post)}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="calendar" className="mt-4">
          <CalendarView posts={posts} onSelect={openEdit} />
        </TabsContent>

        <TabsContent value="media" className="mt-4">
          <MediaLibrary media={media} canManage={canPublish} onChange={invalidateMedia} />
        </TabsContent>
      </Tabs>

      {/* Composer dialog */}
      <Composer
        open={composerOpen}
        onOpenChange={setComposerOpen}
        composer={composer}
        setComposer={setComposer}
        websites={websites}
        media={media}
        togglePlatform={togglePlatform}
        onAiAssist={handleAiAssist}
        aiLoading={aiAssist.isPending}
        onSaveDraft={() => handleSave("draft")}
        onSaveApprove={() => handleSave("approved")}
        saving={createPost.isPending || updatePost.isPending}
      />
    </div>
  );
}

// ─── Post Card ─────────────────────────────────────────────────────────────
function PostCard({
  post,
  attribution,
  canPublish,
  onEdit,
  onApprove,
  onSchedule,
  onPublish,
  onDelete,
}: {
  post: SocialPost;
  attribution?: PostAttributionEntry;
  canPublish: boolean;
  onEdit: () => void;
  onApprove: () => void;
  onSchedule: () => void;
  onPublish: () => void;
  onDelete: () => void;
}) {
  const totalReach = post.targets.reduce((s, t) => s + t.reach, 0);
  const totalLikes = post.targets.reduce((s, t) => s + t.likes, 0);
  const totalClicks = post.targets.reduce((s, t) => s + t.clicks, 0);

  return (
    <Card className="hover:bg-muted/5 transition-colors">
      <CardContent className="p-5">
        <div className="flex flex-col gap-3">
          {/* Top row: title + status + platforms */}
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{post.title}</h3>
                <StatusBadge status={post.status} />
              </div>
              <p className="text-sm text-muted-foreground line-clamp-2 mt-0.5">{post.body}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
              {post.targets.map((t) => (
                <PlatformIcon key={t.id} id={t.platform} className="h-4 w-4" />
              ))}
            </div>
          </div>

          {/* Meta row: asset + schedule + media count */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {(post.websiteDisplayName ?? post.websiteDomain) && (
              <span className="flex items-center gap-1.5">
                <Globe className="h-3 w-3" />
                <span className="font-medium text-foreground">
                  {post.websiteDisplayName ?? post.websiteDomain}
                </span>
              </span>
            )}
            {post.authorName && (
              <span className="flex items-center gap-1">{post.authorName}</span>
            )}
            {post.scheduledFor && (
              <span className="flex items-center gap-1">
                <CalendarClock className="h-3 w-3" />
                {format(parseISO(post.scheduledFor), "MMM d, yyyy h:mm a")}
              </span>
            )}
            {post.mediaUrls.length > 0 && (
              <span className="flex items-center gap-1">
                <ImageIcon className="h-3 w-3" /> {post.mediaUrls.length} media
              </span>
            )}
          </div>

          {/* Published analytics */}
          {post.status === "published" && (totalReach > 0 || totalLikes > 0) && (
            <div className="flex flex-wrap items-center gap-4 rounded-lg bg-muted/40 px-4 py-2.5 text-sm">
              <span className="flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium">{totalReach.toLocaleString()}</span>
                <span className="text-muted-foreground">reach</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Heart className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium">{totalLikes.toLocaleString()}</span>
                <span className="text-muted-foreground">likes</span>
              </span>
              <span className="flex items-center gap-1.5">
                <MousePointerClick className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium">{totalClicks.toLocaleString()}</span>
                <span className="text-muted-foreground">clicks</span>
              </span>
            </div>
          )}

          {/* UTM attribution */}
          {post.status === "published" && attribution && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-emerald-500/5 border border-emerald-500/20 px-4 py-2.5 text-xs">
              <span className="flex items-center gap-1 font-medium">
                <LinkIcon className="h-3 w-3 text-primary" /> UTM
              </span>
              <span className="text-muted-foreground">{attribution.sessions.toLocaleString()} sessions</span>
              <span className="text-muted-foreground">{attribution.conversions.toLocaleString()} conversions</span>
              <span className="text-emerald-500 font-medium">
                ${attribution.revenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} revenue
              </span>
              <span className="text-muted-foreground">{attribution.conversionRatePct}% conv.</span>
              {attribution.campaign && <Badge variant="outline" className="text-[10px]">{attribution.campaign}</Badge>}
            </div>
          )}

          {/* Per-platform breakdown for published */}
          {post.status === "published" && post.targets.length > 1 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {post.targets.map((t) => (
                <div key={t.id} className="flex items-center gap-2 rounded-md bg-muted/30 px-3 py-1.5 text-xs">
                  <PlatformIcon id={t.platform} className="h-3.5 w-3.5 shrink-0" />
                  <span className="text-muted-foreground truncate">
                    {t.reach > 0 ? `${t.reach.toLocaleString()} reach` : t.status}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Actions */}
          {canPublish && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/50">
              {post.status !== "published" && (
                <Button size="sm" variant="outline" onClick={onEdit}>Edit</Button>
              )}
              {post.status === "draft" && (
                <Button size="sm" variant="outline" onClick={onApprove}>
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve
                </Button>
              )}
              {post.status === "approved" && post.scheduledFor && (
                <Button size="sm" variant="outline" onClick={onSchedule}>
                  <CalendarClock className="h-3.5 w-3.5 mr-1" /> Schedule
                </Button>
              )}
              {(post.status === "approved" || post.status === "scheduled") && (
                <Button size="sm" onClick={onPublish}>
                  <Send className="h-3.5 w-3.5 mr-1" /> Publish now
                </Button>
              )}
              {post.status !== "published" && (
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive ml-auto" onClick={onDelete}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Composer Dialog ────────────────────────────────────────────────────────
function Composer({
  open,
  onOpenChange,
  composer,
  setComposer,
  websites,
  media,
  togglePlatform,
  onAiAssist,
  aiLoading,
  onSaveDraft,
  onSaveApprove,
  saving,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  composer: ComposerState;
  setComposer: React.Dispatch<React.SetStateAction<ComposerState>>;
  websites: Website[];
  media: MediaAsset[];
  togglePlatform: (id: PlatformId) => void;
  onAiAssist: () => void;
  aiLoading: boolean;
  onSaveDraft: () => void;
  onSaveApprove: () => void;
  saving: boolean;
}) {
  const [activePlatformTab, setActivePlatformTab] = useState<PlatformId | "base">("base");

  function toggleMediaUrl(url: string) {
    setComposer((c) => ({
      ...c,
      mediaUrls: c.mediaUrls.includes(url)
        ? c.mediaUrls.filter((u) => u !== url)
        : [...c.mediaUrls, url],
    }));
  }

  const activePlatform = composer.selectedPlatforms.includes(activePlatformTab as PlatformId)
    ? (activePlatformTab as PlatformId)
    : null;
  const charLimit = activePlatform
    ? PLATFORMS.find((p) => p.id === activePlatform)?.charLimit ?? null
    : null;
  const activeContent = activePlatform ? (composer.overrides[activePlatform] ?? "") : composer.body;
  const charCount = activeContent.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4 text-primary" />
            {composer.id ? "Edit Post" : "New Post"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {/* Asset selector — first and prominent */}
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" /> Asset (brand / website)
            </Label>
            <AssetCombobox
              websites={websites}
              value={composer.websiteId}
              onChange={(id) => setComposer((c) => ({ ...c, websiteId: id }))}
              placeholder="No asset — global post"
              showAll={false}
            />
            {composer.websiteId == null && (
              <p className="text-xs text-muted-foreground">
                Pick an asset to associate this post with a specific brand or website.
              </p>
            )}
          </div>

          {/* Title */}
          <div className="space-y-1.5">
            <Label>Title</Label>
            <Input
              value={composer.title}
              onChange={(e) => setComposer((c) => ({ ...c, title: e.target.value }))}
              placeholder="Internal name for this post"
            />
          </div>

          {/* Platform selector */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-y-2">
              <Label>Platforms</Label>
              <Button size="sm" variant="outline" onClick={onAiAssist} disabled={aiLoading}>
                <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                {aiLoading ? "Generating…" : "AI tailor copy"}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => {
                const active = composer.selectedPlatforms.includes(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      togglePlatform(p.id);
                      if (!active) setActivePlatformTab(p.id);
                    }}
                    className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition ${
                      active ? "border-primary bg-primary/10" : "border-border hover:bg-accent"
                    }`}
                  >
                    <PlatformIcon id={p.id} className="h-4 w-4" />
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Content tabs: Base + per-platform overrides */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-y-2">
              <Label>Content</Label>
              {charLimit && (
                <span className={`text-xs ${charCount > charLimit ? "text-destructive" : "text-muted-foreground"}`}>
                  {charCount}/{charLimit}
                </span>
              )}
            </div>
            <div className="border rounded-lg overflow-hidden">
              {/* Tab strip */}
              <div className="flex border-b bg-muted/40 overflow-x-auto">
                <button
                  onClick={() => setActivePlatformTab("base")}
                  className={`px-4 py-2 text-sm font-medium shrink-0 transition ${
                    activePlatformTab === "base"
                      ? "bg-background border-b-2 border-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Base message
                </button>
                {composer.selectedPlatforms.map((p) => {
                  const plat = PLATFORMS.find((x) => x.id === p);
                  const hasOverride = !!composer.overrides[p]?.trim();
                  return (
                    <button
                      key={p}
                      onClick={() => setActivePlatformTab(p)}
                      className={`flex items-center gap-1.5 px-3 py-2 text-sm shrink-0 transition ${
                        activePlatformTab === p
                          ? "bg-background border-b-2 border-primary font-medium"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <PlatformIcon id={p} className="h-3.5 w-3.5" />
                      {plat?.name}
                      {hasOverride && (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      )}
                    </button>
                  );
                })}
              </div>
              {/* Editor */}
              <div className="p-3">
                {activePlatformTab === "base" ? (
                  <Textarea
                    rows={5}
                    value={composer.body}
                    onChange={(e) => setComposer((c) => ({ ...c, body: e.target.value }))}
                    placeholder="Write once — this becomes the default for all platforms unless overridden"
                    className="border-0 focus-visible:ring-0 px-0 resize-none"
                  />
                ) : (
                  <div className="space-y-2">
                    <Textarea
                      rows={5}
                      value={composer.overrides[activePlatformTab] ?? ""}
                      onChange={(e) =>
                        setComposer((c) => ({
                          ...c,
                          overrides: { ...c.overrides, [activePlatformTab]: e.target.value },
                        }))
                      }
                      placeholder={`Custom copy for ${PLATFORMS.find((p) => p.id === activePlatformTab)?.name ?? activePlatformTab} — leave blank to use base message`}
                      className="border-0 focus-visible:ring-0 px-0 resize-none"
                    />
                    {composer.overrides[activePlatformTab] && (
                      <button
                        className="text-xs text-muted-foreground hover:text-destructive transition"
                        onClick={() =>
                          setComposer((c) => {
                            const next = { ...c.overrides };
                            delete next[activePlatformTab];
                            return { ...c, overrides: next };
                          })
                        }
                      >
                        ✕ Clear override (use base message)
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Schedule + UTM row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Schedule</Label>
              <Input
                type="datetime-local"
                value={composer.scheduledFor}
                onChange={(e) => setComposer((c) => ({ ...c, scheduledFor: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>UTM Campaign</Label>
              <Input
                value={composer.utmCampaign}
                onChange={(e) => setComposer((c) => ({ ...c, utmCampaign: e.target.value }))}
                placeholder="summer-sale (optional)"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Landing URL</Label>
            <Input
              value={composer.landingUrl}
              onChange={(e) => setComposer((c) => ({ ...c, landingUrl: e.target.value }))}
              placeholder="https://yoursite.com/landing — defaults to asset domain"
            />
          </div>

          {/* UTM toggle */}
          <div className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              id="utm-toggle"
              checked={composer.utmEnabled}
              onChange={(e) => setComposer((c) => ({ ...c, utmEnabled: e.target.checked }))}
              className="h-4 w-4 accent-primary"
            />
            <label htmlFor="utm-toggle" className="cursor-pointer">
              Append UTM tracking parameters
            </label>
          </div>

          {/* Media selector */}
          {media.length > 0 && (
            <div className="space-y-2">
              <Label>Media</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {media.slice(0, 8).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => toggleMediaUrl(m.url)}
                    className={`relative aspect-video rounded-md overflow-hidden border-2 transition ${
                      composer.mediaUrls.includes(m.url)
                        ? "border-primary"
                        : "border-transparent hover:border-muted-foreground/40"
                    }`}
                  >
                    {m.type === "image" ? (
                      <img src={m.url} alt={m.fileName} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full bg-muted flex items-center justify-center">
                        <Film className="h-4 w-4 text-muted-foreground" />
                      </div>
                    )}
                    {composer.mediaUrls.includes(m.url) && (
                      <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                        <Check className="h-5 w-5 text-primary-foreground bg-primary rounded-full p-0.5" />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2 pt-4 border-t">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onSaveDraft} disabled={saving}>
              Save draft
            </Button>
            <Button onClick={onSaveApprove} disabled={saving}>
              <CheckCircle2 className="h-4 w-4 mr-1.5" />
              {composer.id ? "Save & approve" : "Create & approve"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Calendar View ─────────────────────────────────────────────────────────
function CalendarView({ posts, onSelect }: { posts: SocialPost[]; onSelect: (p: SocialPost) => void }) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const byDay = useMemo(() => {
    const map = new Map<string, SocialPost[]>();
    for (const p of posts) {
      const ref = p.scheduledFor ?? p.publishedAt;
      if (!ref) continue;
      const d = new Date(ref);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const arr = map.get(key) ?? [];
      arr.push(p);
      map.set(key, arr);
    }
    return map;
  }, [posts]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">
          {cursor.toLocaleString(undefined, { month: "long", year: "numeric" })}
        </CardTitle>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={() => setCursor(new Date(year, month - 1, 1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="outline" onClick={() => setCursor(new Date(year, month + 1, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-7 text-center text-xs font-medium text-muted-foreground mb-1">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="py-1">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-border rounded-md overflow-hidden">
          {cells.map((day, i) => {
            const dayPosts = day ? byDay.get(`${year}-${month}-${day}`) ?? [] : [];
            return (
              <div key={day ?? `e-${i}`} className="bg-card min-h-20 p-1 text-left">
                {day && <div className="text-xs text-muted-foreground mb-1">{day}</div>}
                {dayPosts.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => onSelect(p)}
                    className="w-full text-left text-[11px] leading-tight rounded px-1.5 py-1 bg-primary/10 hover:bg-primary/20 truncate flex items-center gap-1 mb-0.5"
                  >
                    <span className="flex gap-0.5 shrink-0">
                      {p.targets.slice(0, 3).map((t) => (
                        <PlatformIcon key={t.id} id={t.platform} className="h-3 w-3" />
                      ))}
                    </span>
                    <span className="truncate">{p.title}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Media Library ─────────────────────────────────────────────────────────
function MediaLibrary({ media, canManage, onChange }: {
  media: MediaAsset[];
  canManage: boolean;
  onChange: () => void;
}) {
  const { toast } = useToast();
  const createMedia = useCreateMedia();
  const deleteMedia = useDeleteMedia();
  const [url, setUrl] = useState("");
  const [fileName, setFileName] = useState("");

  function add() {
    if (!url.trim() || !fileName.trim()) {
      toast({ title: "URL and file name required", variant: "destructive" });
      return;
    }
    const isVideo = /\.(mp4|mov|webm)$/i.test(fileName);
    createMedia.mutate(
      { data: { url, fileName, type: isVideo ? "video" : "image" } },
      {
        onSuccess: () => { setUrl(""); setFileName(""); onChange(); toast({ title: "Media added" }); },
        onError: () => toast({ title: "Add failed", variant: "destructive" }),
      },
    );
  }

  function remove(id: number) {
    deleteMedia.mutate(
      { mediaId: id },
      { onSuccess: () => { onChange(); toast({ title: "Removed" }); } },
    );
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <Card>
          <CardContent className="p-4 flex flex-col sm:flex-row gap-2">
            <Input placeholder="Image or video URL" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Input placeholder="File name (e.g. promo.jpg)" value={fileName} onChange={(e) => setFileName(e.target.value)} className="sm:w-64" />
            <Button onClick={add} disabled={createMedia.isPending}>
              <Plus className="h-4 w-4 mr-1" /> Add
            </Button>
          </CardContent>
        </Card>
      )}
      {media.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">No media yet.</CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {media.map((m) => (
            <Card key={m.id} className="overflow-hidden group">
              <div className="aspect-video bg-muted relative">
                {m.type === "image" ? (
                  <img src={m.url} alt={m.fileName} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Film className="h-8 w-8 text-muted-foreground" />
                  </div>
                )}
                {canManage && (
                  <Button
                    size="icon"
                    variant="destructive"
                    className="absolute top-1 right-1 h-7 w-7 opacity-0 group-hover:opacity-100 transition"
                    onClick={() => remove(m.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              <div className="p-2 text-xs truncate flex items-center gap-1">
                {m.type === "video" ? <Film className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}
                {m.fileName}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
