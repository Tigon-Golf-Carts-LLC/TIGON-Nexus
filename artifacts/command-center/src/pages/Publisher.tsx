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
  type SocialPost,
  type MediaAsset,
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
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
} from "lucide-react";
import { SiMeta, SiX, SiYoutube } from "react-icons/si";
import { FaLinkedin } from "react-icons/fa6";

const PLATFORMS = [
  { id: "meta", name: "Meta", icon: SiMeta, color: "#0866FF" },
  { id: "x", name: "X", icon: SiX, color: "currentColor" },
  { id: "linkedin", name: "LinkedIn", icon: FaLinkedin, color: "#0A66C2" },
  { id: "youtube", name: "YouTube", icon: SiYoutube, color: "#FF0000" },
] as const;

type PlatformId = (typeof PLATFORMS)[number]["id"];

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  approved: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  scheduled: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  published: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  failed: "bg-destructive/15 text-destructive border-destructive/30",
};

function PlatformIcon({ id, className }: { id: string; className?: string }) {
  const p = PLATFORMS.find((x) => x.id === id);
  if (!p) return null;
  const Icon = p.icon;
  return <Icon className={className} style={p.color !== "currentColor" ? { color: p.color } : undefined} />;
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={STATUS_STYLES[status] ?? ""}>
      {status}
    </Badge>
  );
}

interface ComposerState {
  id?: number;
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

export default function Publisher() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const canPublish = me?.role === "admin" || me?.role === "publisher";

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const { data: posts, isLoading } = useListPosts(
    statusFilter === "all" ? undefined : { status: statusFilter as never },
  );
  const { data: media } = useListMedia();
  const { data: attribution } = useGetAttribution({ period: "all" });

  const attributionByPost = useMemo(() => {
    const map = new Map<number, PostAttributionEntry>();
    for (const entry of attribution?.topPosts ?? []) {
      map.set(entry.postId, entry);
    }
    return map;
  }, [attribution]);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composer, setComposer] = useState<ComposerState>(EMPTY_COMPOSER);

  const invalidatePosts = () => {
    queryClient.invalidateQueries({ queryKey: getListPostsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetAttributionQueryKey() });
  };
  const invalidateMedia = () =>
    queryClient.invalidateQueries({ queryKey: getListMediaQueryKey() });

  const createPost = useCreatePost();
  const updatePost = useUpdatePost();
  const deletePost = useDeletePost();
  const updateStatus = useUpdatePostStatus();
  const publishPost = usePublishPost();
  const aiAssist = useAiAssist();

  function openNew() {
    setComposer(EMPTY_COMPOSER);
    setComposerOpen(true);
  }

  function openEdit(post: SocialPost) {
    setComposer({
      id: post.id,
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

  function toggleMedia(url: string) {
    setComposer((c) => ({
      ...c,
      mediaUrls: c.mediaUrls.includes(url)
        ? c.mediaUrls.filter((u) => u !== url)
        : [...c.mediaUrls, url],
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
      toast({ title: "Add a topic first", description: "Write a title or body to base copy on.", variant: "destructive" });
      return;
    }
    if (composer.selectedPlatforms.length === 0) {
      toast({ title: "Select platforms", description: "Pick at least one platform to tailor copy for.", variant: "destructive" });
      return;
    }
    aiAssist.mutate(
      {
        data: {
          topic: composer.body.trim() || composer.title.trim(),
          platforms: composer.selectedPlatforms,
        },
      },
      {
        onSuccess: (res) => {
          setComposer((c) => ({
            ...c,
            overrides: {
              ...c.overrides,
              ...Object.fromEntries(res.variations.map((v) => [v.platform, v.content])),
            },
          }));
          toast({ title: "AI copy generated", description: `Tailored ${res.variations.length} platform variations.` });
        },
        onError: () => toast({ title: "AI assist failed", variant: "destructive" }),
      },
    );
  }

  function handleSave(status?: "draft" | "approved") {
    if (!composer.title.trim() || !composer.body.trim()) {
      toast({ title: "Title and body required", variant: "destructive" });
      return;
    }
    if (composer.selectedPlatforms.length === 0) {
      toast({ title: "Select at least one platform", variant: "destructive" });
      return;
    }
    const scheduledFor = composer.scheduledFor
      ? new Date(composer.scheduledFor).toISOString()
      : null;

    if (composer.id) {
      updatePost.mutate(
        {
          postId: composer.id,
          data: {
            title: composer.title,
            body: composer.body,
            scheduledFor,
            mediaUrls: composer.mediaUrls,
            utmEnabled: composer.utmEnabled,
            utmCampaign: composer.utmCampaign.trim() || null,
            landingUrl: composer.landingUrl.trim() || null,
            targets: buildTargets(),
          },
        },
        {
          onSuccess: () => {
            invalidatePosts();
            setComposerOpen(false);
            toast({ title: "Post updated" });
          },
          onError: () => toast({ title: "Update failed", variant: "destructive" }),
        },
      );
    } else {
      createPost.mutate(
        {
          data: {
            title: composer.title,
            body: composer.body,
            status: status ?? "draft",
            scheduledFor,
            mediaUrls: composer.mediaUrls,
            utmEnabled: composer.utmEnabled,
            utmCampaign: composer.utmCampaign.trim() || null,
            landingUrl: composer.landingUrl.trim() || null,
            targets: buildTargets(),
          },
        },
        {
          onSuccess: () => {
            invalidatePosts();
            setComposerOpen(false);
            toast({ title: "Post created" });
          },
          onError: () => toast({ title: "Create failed", variant: "destructive" }),
        },
      );
    }
  }

  function transition(post: SocialPost, status: "draft" | "approved" | "scheduled") {
    updateStatus.mutate(
      {
        postId: post.id,
        data: { status, scheduledFor: post.scheduledFor ?? null },
      },
      {
        onSuccess: () => {
          invalidatePosts();
          toast({ title: `Moved to ${status}` });
        },
        onError: () => toast({ title: "Status change failed", variant: "destructive" }),
      },
    );
  }

  function publishNow(post: SocialPost) {
    publishPost.mutate(
      { postId: post.id },
      {
        onSuccess: () => {
          invalidatePosts();
          toast({ title: "Published", description: "Simulated publish complete with seeded analytics." });
        },
        onError: () => toast({ title: "Publish failed", variant: "destructive" }),
      },
    );
  }

  function removePost(post: SocialPost) {
    if (!confirm(`Delete "${post.title}"?`)) return;
    deletePost.mutate(
      { postId: post.id },
      {
        onSuccess: () => {
          invalidatePosts();
          toast({ title: "Post deleted" });
        },
      },
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Send className="h-6 w-6 text-primary" /> Publisher
          </h1>
          <p className="text-sm text-muted-foreground">
            Compose once, customize per platform, schedule, and track engagement.
          </p>
        </div>
        {canPublish && (
          <Button onClick={openNew}>
            <Plus className="h-4 w-4 mr-2" /> New Post
          </Button>
        )}
      </div>

      <Tabs defaultValue="queue">
        <TabsList>
          <TabsTrigger value="queue">Queue</TabsTrigger>
          <TabsTrigger value="calendar">Calendar</TabsTrigger>
          <TabsTrigger value="media">Media Library</TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="space-y-4">
          <div className="flex items-center gap-3">
            <Label className="text-sm text-muted-foreground">Filter</Label>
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
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-28 w-full" />
              ))}
            </div>
          ) : !posts || posts.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                No posts yet. Create your first post to get started.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {posts.map((post) => (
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
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="calendar">
          <CalendarView posts={posts ?? []} onSelect={openEdit} />
        </TabsContent>

        <TabsContent value="media">
          <MediaLibrary
            media={media ?? []}
            canManage={canPublish}
            onChange={invalidateMedia}
          />
        </TabsContent>
      </Tabs>

      <Composer
        open={composerOpen}
        onOpenChange={setComposerOpen}
        composer={composer}
        setComposer={setComposer}
        media={media ?? []}
        togglePlatform={togglePlatform}
        toggleMedia={toggleMedia}
        onAiAssist={handleAiAssist}
        aiLoading={aiAssist.isPending}
        onSaveDraft={() => handleSave("draft")}
        onSaveApprove={() => handleSave("approved")}
        saving={createPost.isPending || updatePost.isPending}
      />
    </div>
  );
}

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
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold truncate">{post.title}</h3>
              <StatusBadge status={post.status} />
            </div>
            <p className="text-sm text-muted-foreground line-clamp-2 mt-1">{post.body}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {post.targets.map((t) => (
              <PlatformIcon key={t.id} id={t.platform} className="h-4 w-4" />
            ))}
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          {post.websiteDomain && <span>Brand: {post.websiteDomain}</span>}
          {post.scheduledFor && (
            <span className="flex items-center gap-1">
              <CalendarClock className="h-3 w-3" />
              {new Date(post.scheduledFor).toLocaleString()}
            </span>
          )}
          {post.mediaUrls.length > 0 && (
            <span className="flex items-center gap-1">
              <ImageIcon className="h-3 w-3" /> {post.mediaUrls.length}
            </span>
          )}
          {post.status === "published" && (
            <span>
              {totalReach.toLocaleString()} reach · {totalLikes.toLocaleString()} likes ·{" "}
              {totalClicks.toLocaleString()} clicks
            </span>
          )}
        </div>

        {post.status === "published" && attribution && (
          <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted/50 px-3 py-2 text-xs">
            <span className="flex items-center gap-1 font-medium text-foreground">
              <LinkIcon className="h-3 w-3 text-primary" /> UTM attribution
            </span>
            <span className="text-muted-foreground">
              {attribution.sessions.toLocaleString()} sessions
            </span>
            <span className="text-muted-foreground">
              {attribution.conversions.toLocaleString()} conversions
            </span>
            <span className="text-emerald-500 font-medium">
              ${attribution.revenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} revenue
            </span>
            <span className="text-muted-foreground">
              {attribution.conversionRatePct}% conv. rate
            </span>
            {attribution.campaign && (
              <Badge variant="outline" className="text-[10px]">{attribution.campaign}</Badge>
            )}
          </div>
        )}

        {canPublish && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {post.status !== "published" && (
              <Button size="sm" variant="outline" onClick={onEdit}>
                Edit
              </Button>
            )}
            {post.status === "draft" && (
              <Button size="sm" variant="outline" onClick={onApprove}>
                <CheckCircle2 className="h-4 w-4 mr-1" /> Approve
              </Button>
            )}
            {post.status === "approved" && post.scheduledFor && (
              <Button size="sm" variant="outline" onClick={onSchedule}>
                <CalendarClock className="h-4 w-4 mr-1" /> Schedule
              </Button>
            )}
            {(post.status === "approved" || post.status === "scheduled") && (
              <Button size="sm" onClick={onPublish}>
                <Send className="h-4 w-4 mr-1" /> Publish now
              </Button>
            )}
            {post.status !== "published" && (
              <Button size="sm" variant="ghost" className="text-destructive" onClick={onDelete}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CalendarView({
  posts,
  onSelect,
}: {
  posts: SocialPost[];
  onSelect: (post: SocialPost) => void;
}) {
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

  const monthLabel = cursor.toLocaleString(undefined, { month: "long", year: "numeric" });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-lg">{monthLabel}</CardTitle>
        <div className="flex items-center gap-2">
          <Button size="icon" variant="outline" onClick={() => setCursor(new Date(year, month - 1, 1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="outline" onClick={() => setCursor(new Date(year, month + 1, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-7 gap-px text-center text-xs font-medium text-muted-foreground mb-1">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-border rounded-md overflow-hidden">
          {cells.map((day, i) => {
            const key = day ? `${year}-${month}-${day}` : `empty-${i}`;
            const dayPosts = day ? byDay.get(`${year}-${month}-${day}`) ?? [] : [];
            return (
              <div key={key} className="bg-card min-h-24 p-1.5 text-left align-top">
                {day && <div className="text-xs text-muted-foreground mb-1">{day}</div>}
                <div className="space-y-1">
                  {dayPosts.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => onSelect(p)}
                      className="w-full text-left text-[11px] leading-tight rounded px-1.5 py-1 bg-primary/10 hover:bg-primary/20 truncate flex items-center gap-1"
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
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function MediaLibrary({
  media,
  canManage,
  onChange,
}: {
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
        onSuccess: () => {
          setUrl("");
          setFileName("");
          onChange();
          toast({ title: "Media added" });
        },
        onError: () => toast({ title: "Add failed", variant: "destructive" }),
      },
    );
  }

  function remove(id: number) {
    deleteMedia.mutate(
      { mediaId: id },
      {
        onSuccess: () => {
          onChange();
          toast({ title: "Media removed" });
        },
      },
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
          <CardContent className="py-12 text-center text-muted-foreground">
            No media yet.
          </CardContent>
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

function Composer({
  open,
  onOpenChange,
  composer,
  setComposer,
  media,
  togglePlatform,
  toggleMedia,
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
  media: MediaAsset[];
  togglePlatform: (id: PlatformId) => void;
  toggleMedia: (url: string) => void;
  onAiAssist: () => void;
  aiLoading: boolean;
  onSaveDraft: () => void;
  onSaveApprove: () => void;
  saving: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{composer.id ? "Edit Post" : "New Post"}</DialogTitle>
          <DialogDescription>
            Write the base message, then tailor per platform. Publishing is simulated for this demo.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Title</Label>
            <Input
              value={composer.title}
              onChange={(e) => setComposer((c) => ({ ...c, title: e.target.value }))}
              placeholder="Internal name for this post"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Base message</Label>
            <Textarea
              rows={3}
              value={composer.body}
              onChange={(e) => setComposer((c) => ({ ...c, body: e.target.value }))}
              placeholder="Write once — this is the default for every platform"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Platforms</Label>
              <Button size="sm" variant="outline" onClick={onAiAssist} disabled={aiLoading}>
                <Sparkles className="h-4 w-4 mr-1" />
                {aiLoading ? "Generating…" : "AI assist"}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => {
                const active = composer.selectedPlatforms.includes(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => togglePlatform(p.id)}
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

          {composer.selectedPlatforms.length > 0 && (
            <div className="space-y-3">
              <Label>Per-platform copy</Label>
              {composer.selectedPlatforms.map((p) => (
                <div key={p} className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <PlatformIcon id={p} className="h-4 w-4" />
                    {PLATFORMS.find((x) => x.id === p)?.name}
                  </div>
                  <Textarea
                    rows={2}
                    value={composer.overrides[p] ?? ""}
                    onChange={(e) =>
                      setComposer((c) => ({
                        ...c,
                        overrides: { ...c.overrides, [p]: e.target.value },
                      }))
                    }
                    placeholder="Leave blank to use the base message"
                  />
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Schedule for (optional)</Label>
            <Input
              type="datetime-local"
              value={composer.scheduledFor}
              onChange={(e) => setComposer((c) => ({ ...c, scheduledFor: e.target.value }))}
              className="w-64"
            />
          </div>

          <div className="space-y-3 rounded-md border border-border p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <LinkIcon className="h-4 w-4 text-primary" />
                <Label className="font-medium">UTM link tracking</Label>
              </div>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <Checkbox
                  checked={composer.utmEnabled}
                  onCheckedChange={(v) =>
                    setComposer((c) => ({ ...c, utmEnabled: v === true }))
                  }
                />
                {composer.utmEnabled ? "Enabled" : "Disabled"}
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              When enabled, destination links are auto-tagged with UTM parameters at
              schedule time so published posts can be attributed to sessions,
              conversions, and revenue.
            </p>
            {composer.utmEnabled && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Campaign (optional)</Label>
                  <Input
                    value={composer.utmCampaign}
                    onChange={(e) =>
                      setComposer((c) => ({ ...c, utmCampaign: e.target.value }))
                    }
                    placeholder="e.g. spring_launch"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Landing URL (optional)</Label>
                  <Input
                    value={composer.landingUrl}
                    onChange={(e) =>
                      setComposer((c) => ({ ...c, landingUrl: e.target.value }))
                    }
                    placeholder="https://… (defaults to brand site)"
                  />
                </div>
              </div>
            )}
          </div>

          {media.length > 0 && (
            <div className="space-y-2">
              <Label>Attach media</Label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {media.map((m) => {
                  const selected = composer.mediaUrls.includes(m.url);
                  return (
                    <button
                      key={m.id}
                      onClick={() => toggleMedia(m.url)}
                      className={`relative aspect-video rounded-md overflow-hidden border-2 ${
                        selected ? "border-primary" : "border-transparent"
                      }`}
                    >
                      {m.type === "image" ? (
                        <img src={m.url} alt={m.fileName} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-muted">
                          <Film className="h-5 w-5 text-muted-foreground" />
                        </div>
                      )}
                      {selected && (
                        <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                          <Checkbox checked />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onSaveDraft} disabled={saving}>
            {composer.id ? "Save changes" : "Save draft"}
          </Button>
          {!composer.id && (
            <Button onClick={onSaveApprove} disabled={saving}>
              <CheckCircle2 className="h-4 w-4 mr-1" /> Save & approve
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
