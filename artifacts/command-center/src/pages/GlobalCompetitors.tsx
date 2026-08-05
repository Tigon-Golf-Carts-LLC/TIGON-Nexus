import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe,
  useListGlobalCompetitors,
  getListGlobalCompetitorsQueryKey,
  useAddGlobalCompetitor,
  useUpdateGlobalCompetitor,
  useDeleteGlobalCompetitor,
  type GlobalCompetitor,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";
import { useToast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2, ExternalLink, Search, Swords } from "lucide-react";

type FormState = { name: string; url: string; location: string; state: string };
const emptyForm: FormState = { name: "", url: "", location: "", state: "" };

export default function GlobalCompetitors() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const canEdit = me?.role === "admin" || me?.role === "analyst";

  const { data: competitors, isLoading } = useListGlobalCompetitors({
    query: { queryKey: getListGlobalCompetitorsQueryKey() },
  });

  const addCompetitor = useAddGlobalCompetitor();
  const updateCompetitor = useUpdateGlobalCompetitor();
  const deleteCompetitor = useDeleteGlobalCompetitor();

  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [deletingCompetitor, setDeletingCompetitor] = useState<GlobalCompetitor | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: getListGlobalCompetitorsQueryKey() });

  const allStates = Array.from(
    new Set((competitors ?? []).map((c) => c.state).filter((s): s is string => !!s)),
  ).sort();

  const filtered = (competitors ?? []).filter((c) => {
    if (stateFilter !== "all" && c.state !== stateFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.url.toLowerCase().includes(q) ||
      (c.location ?? "").toLowerCase().includes(q) ||
      (c.state ?? "").toLowerCase().includes(q)
    );
  });

  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    filtered,
    {
      name: (c) => c.name,
      url: (c) => c.url,
      location: (c) => c.location,
      state: (c) => c.state,
      createdAt: (c) => c.createdAt,
    },
    { initialKey: "name" },
  );

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyForm);
    setDialogOpen(true);
  };

  const openEdit = (c: GlobalCompetitor) => {
    setEditingId(c.id);
    setForm({ name: c.name, url: c.url, location: c.location ?? "", state: c.state ?? "" });
    setDialogOpen(true);
  };

  const handleSave = () => {
    const data = {
      name: form.name.trim(),
      url: form.url.trim(),
      location: form.location.trim() || null,
      state: form.state.trim() || null,
    };
    if (!data.name || !data.url) return;

    if (editingId === null) {
      addCompetitor.mutate(
        { data },
        {
          onSuccess: () => {
            invalidate();
            setDialogOpen(false);
            toast({ title: "Competitor added", description: data.name });
          },
          onError: (err) =>
            toast({ title: "Failed to add competitor", description: err.message, variant: "destructive" }),
        },
      );
    } else {
      updateCompetitor.mutate(
        { competitorId: editingId, data },
        {
          onSuccess: () => {
            invalidate();
            setDialogOpen(false);
            toast({ title: "Competitor updated", description: data.name });
          },
          onError: (err) =>
            toast({ title: "Failed to update competitor", description: err.message, variant: "destructive" }),
        },
      );
    }
  };

  const handleDelete = () => {
    if (!deletingCompetitor) return;
    deleteCompetitor.mutate(
      { competitorId: deletingCompetitor.id },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: "Competitor removed", description: deletingCompetitor.name });
          setDeletingCompetitor(null);
        },
        onError: (err) => {
          toast({ title: "Failed to remove competitor", description: err.message, variant: "destructive" });
          setDeletingCompetitor(null);
        },
      },
    );
  };

  const saving = addCompetitor.isPending || updateCompetitor.isPending;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Swords className="h-6 w-6" /> Competitors
          </h1>
          <p className="text-muted-foreground mt-1">
            Portfolio-wide directory of competitor businesses.
          </p>
        </div>
        {canEdit && (
          <Button onClick={openAdd}>
            <Plus className="h-4 w-4 mr-1.5" /> Add competitor
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <CardTitle>
                All competitors
                {competitors?.length ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    ({filtered.length === competitors.length
                      ? competitors.length.toLocaleString()
                      : `${filtered.length.toLocaleString()} of ${competitors.length.toLocaleString()}`})
                  </span>
                ) : null}
              </CardTitle>
              <CardDescription className="mt-1">
                Click a column header to sort — e.g. group competitors by state.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8 w-[220px]"
                  placeholder="Search competitors…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              {allStates.length > 0 && (
                <Select value={stateFilter} onValueChange={setStateFilter}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All states</SelectItem>
                    {allStates.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : sorted.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {competitors?.length
                ? "No competitors match your search."
                : "No competitors yet. Add your first one to start building the directory."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="Name" sortKey="name" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                  <SortableHeader label="Website" sortKey="url" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                  <SortableHeader label="Location" sortKey="location" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                  <SortableHeader label="State" sortKey="state" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                  <SortableHeader label="Added" sortKey="createdAt" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
                  {canEdit && <TableHead className="w-[90px]" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        {c.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </TableCell>
                    <TableCell>{c.location || <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{c.state || <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {new Date(c.createdAt).toLocaleDateString()}
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        <div className="flex gap-1 justify-end">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(c)}>
                            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setDeletingCompetitor(c)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId === null ? "Add competitor" : "Edit competitor"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Name</label>
              <Input
                placeholder="e.g. Coastal Carts"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Website URL</label>
              <Input
                placeholder="e.g. coastalcarts.com"
                value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">
                Location <span className="text-muted-foreground font-normal">(city / area, optional)</span>
              </label>
              <Input
                placeholder="e.g. Ocean City"
                value={form.location}
                onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">
                State <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Input
                placeholder="e.g. NJ"
                value={form.state}
                onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={!form.name.trim() || !form.url.trim() || saving}>
              {saving ? "Saving…" : editingId === null ? "Add competitor" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deletingCompetitor} onOpenChange={(open) => !open && setDeletingCompetitor(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {deletingCompetitor?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the competitor from the global directory. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
