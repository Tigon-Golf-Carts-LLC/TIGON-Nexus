import { useState } from "react";
import {
  useListAnnotations,
  getListAnnotationsQueryKey,
  useCreateAnnotation,
  useUpdateAnnotation,
  useDeleteAnnotation,
  useGetMe,
  type Annotation,
  type AnnotationInput,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Plus, Pencil, Trash2, Globe, FileText, Sparkles } from "lucide-react";
import { format, parseISO } from "date-fns";
import { useToast } from "@/hooks/use-toast";

type Period = "7d" | "30d" | "90d" | "all";

const CATEGORY_OPTIONS = [
  "redesign",
  "migration",
  "campaign",
  "content",
  "technical",
  "manual",
  "other",
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function categoryColor(category: string): string {
  switch (category) {
    case "algorithm_update":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30";
    case "redesign":
      return "bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/30";
    case "migration":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30";
    case "campaign":
      return "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30";
    case "content":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
    case "technical":
      return "bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/30";
    case "discovery":
      return "bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/30";
    case "connection":
      return "bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

interface FormState {
  scope: "global" | "site";
  date: string;
  title: string;
  description: string;
  category: string;
}

const EMPTY_FORM: FormState = {
  scope: "site",
  date: todayIso(),
  title: "",
  description: "",
  category: "manual",
};

export function AnnotationsTimeline({
  websiteId,
  title = "Change Log",
  description = "Events correlated with traffic shifts. Google algorithm updates are tracked automatically.",
}: {
  websiteId?: number;
  title?: string;
  description?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();

  const [period, setPeriod] = useState<Period>(websiteId ? "90d" : "90d");
  const params = {
    ...(websiteId != null ? { websiteId } : {}),
    period,
  };

  const { data: annotations, isLoading } = useListAnnotations(params, {
    query: { queryKey: getListAnnotationsQueryKey(params) },
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/annotations"] });

  const createMutation = useCreateAnnotation();
  const updateMutation = useUpdateAnnotation();
  const deleteMutation = useDeleteAnnotation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Annotation | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<Annotation | null>(null);

  function openCreate() {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      date: todayIso(),
      scope: websiteId != null ? "site" : "global",
    });
    setDialogOpen(true);
  }

  function openEdit(a: Annotation) {
    setEditing(a);
    setForm({
      scope: a.scope,
      date: a.date,
      title: a.title,
      description: a.description ?? "",
      category: a.category,
    });
    setDialogOpen(true);
  }

  function canEdit(a: Annotation): boolean {
    if (a.kind !== "annotation" || a.source !== "manual") return false;
    if (me?.role === "admin") return true;
    return a.createdByEmail != null && a.createdByEmail === me?.email;
  }

  function handleSubmit() {
    const trimmed = form.title.trim();
    if (!trimmed) {
      toast({ title: "Title is required", variant: "destructive" });
      return;
    }
    const scope = websiteId != null ? form.scope : "global";
    const body: AnnotationInput = {
      scope,
      websiteId: scope === "site" ? websiteId ?? null : null,
      date: form.date,
      title: trimmed,
      description: form.description.trim() || null,
      category: form.category,
    };

    if (editing) {
      updateMutation.mutate(
        { annotationId: editing.id, data: body },
        {
          onSuccess: () => {
            toast({ title: "Annotation updated" });
            setDialogOpen(false);
            invalidate();
          },
          onError: (err: Error) =>
            toast({ title: "Update failed", description: err.message, variant: "destructive" }),
        },
      );
    } else {
      createMutation.mutate(
        { data: body },
        {
          onSuccess: () => {
            toast({ title: "Annotation added" });
            setDialogOpen(false);
            invalidate();
          },
          onError: (err: Error) =>
            toast({ title: "Could not add annotation", description: err.message, variant: "destructive" }),
        },
      );
    }
  }

  function handleDelete() {
    if (!deleteTarget) return;
    deleteMutation.mutate(
      { annotationId: deleteTarget.id },
      {
        onSuccess: () => {
          toast({ title: "Annotation deleted" });
          setDeleteTarget(null);
          invalidate();
        },
        onError: (err: Error) =>
          toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
      },
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
            <SelectTrigger className="h-8 w-[130px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
              <SelectItem value="all">All time</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : annotations?.length ? (
          <ol className="relative space-y-4 border-l border-border pl-6">
            {annotations.map((a) => (
              <li key={`${a.kind}-${a.id}`} className="relative">
                <span className="absolute -left-[27px] flex h-5 w-5 items-center justify-center rounded-full border bg-background">
                  {a.kind === "algorithm" ? (
                    <Sparkles className="h-3 w-3 text-amber-500" />
                  ) : a.scope === "global" ? (
                    <Globe className="h-3 w-3 text-muted-foreground" />
                  ) : (
                    <FileText className="h-3 w-3 text-muted-foreground" />
                  )}
                </span>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {format(parseISO(a.date), "MMM d, yyyy")}
                      </span>
                      <Badge variant="outline" className={categoryColor(a.category)}>
                        {a.category.replace(/_/g, " ")}
                      </Badge>
                      {a.source === "auto" && (
                        <Badge variant="outline" className="text-xs">auto</Badge>
                      )}
                    </div>
                    <p className="mt-1 font-medium leading-snug">{a.title}</p>
                    {a.description && (
                      <p className="mt-0.5 text-sm text-muted-foreground">{a.description}</p>
                    )}
                  </div>
                  {canEdit(a) && (
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(a)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive"
                        onClick={() => setDeleteTarget(a)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No events in this period. Add one to start tracking changes.
          </div>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit annotation" : "Add annotation"}</DialogTitle>
            <DialogDescription>
              Record a change so it shows on the timeline and feeds AI insights.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {websiteId != null && (
              <div className="space-y-2">
                <Label>Scope</Label>
                <Select
                  value={form.scope}
                  onValueChange={(v) => setForm((f) => ({ ...f, scope: v as "global" | "site" }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="site">This site only</SelectItem>
                    <SelectItem value="global">Global (all sites)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="ann-date">Date</Label>
              <Input
                id="ann-date"
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ann-title">Title</Label>
              <Input
                id="ann-title"
                value={form.title}
                placeholder="e.g. Homepage redesign launched"
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ann-category">Category</Label>
              <Select
                value={form.category}
                onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}
              >
                <SelectTrigger id="ann-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORY_OPTIONS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ann-desc">Description (optional)</Label>
              <Textarea
                id="ann-desc"
                value={form.description}
                rows={3}
                placeholder="What changed and what to watch for."
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              {editing ? "Save changes" : "Add annotation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteTarget != null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this annotation?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleteTarget?.title}" will be permanently removed from the timeline.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleteMutation.isPending}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
