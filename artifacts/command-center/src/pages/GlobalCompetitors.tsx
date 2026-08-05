import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe,
  useListGlobalCompetitors,
  getListGlobalCompetitorsQueryKey,
  useAddGlobalCompetitor,
  useUpdateGlobalCompetitor,
  useDeleteGlobalCompetitor,
  useImportGlobalCompetitors,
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
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { Textarea } from "@/components/ui/textarea";
import { Plus, Pencil, Trash2, ExternalLink, Search, Swords, Upload } from "lucide-react";

type FormState = { name: string; url: string; location: string; state: string };
const emptyForm: FormState = { name: "", url: "", location: "", state: "" };

type CsvRow = { name: string; url: string; location: string | null; state: string | null };

// Minimal RFC-4180 CSV parser (quoted fields, doubled quotes, CRLF).
function parseCsvCells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

// Parse CSV text into competitor rows. Columns: name,url,location,state.
// A header row (first cell "name") is detected and skipped; header order is
// respected when present, otherwise positional order is assumed.
function parseCompetitorCsv(text: string): { rows: CsvRow[]; badLines: number } {
  const cells = parseCsvCells(text);
  if (cells.length === 0) return { rows: [], badLines: 0 };

  let colIndex = { name: 0, url: 1, location: 2, state: 3 };
  let dataRows = cells;
  const first = cells[0].map((c) => c.trim().toLowerCase());
  if (first.includes("name") && first.includes("url")) {
    colIndex = {
      name: first.indexOf("name"),
      url: first.indexOf("url"),
      location: first.indexOf("location"),
      state: first.indexOf("state"),
    };
    dataRows = cells.slice(1);
  }

  const rows: CsvRow[] = [];
  let badLines = 0;
  for (const r of dataRows) {
    const name = (r[colIndex.name] ?? "").trim();
    const url = (r[colIndex.url] ?? "").trim();
    if (!name || !url) {
      badLines++;
      continue;
    }
    rows.push({
      name,
      url,
      location: colIndex.location >= 0 ? (r[colIndex.location] ?? "").trim() || null : null,
      state: colIndex.state >= 0 ? (r[colIndex.state] ?? "").trim() || null : null,
    });
  }
  return { rows, badLines };
}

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
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importCompetitors = useImportGlobalCompetitors();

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
      trackedOn: (c) => c.trackedOn.length,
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
          onError: (err) => {
            const apiError = (err as { status?: number; data?: { error?: string } | null }) ?? {};
            const isDuplicate = apiError.status === 409;
            toast({
              title: isDuplicate ? "Already in the directory" : "Failed to add competitor",
              description: apiError.data?.error ?? err.message,
              variant: "destructive",
            });
          },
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

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportText(String(reader.result ?? ""));
    reader.onerror = () =>
      toast({ title: "Could not read file", description: file.name, variant: "destructive" });
    reader.readAsText(file);
  };

  const importPreview = parseCompetitorCsv(importText);

  const handleImport = () => {
    const { rows, badLines } = importPreview;
    if (rows.length === 0) {
      toast({
        title: "Nothing to import",
        description: "No rows with both a name and a URL were found.",
        variant: "destructive",
      });
      return;
    }
    importCompetitors.mutate(
      { data: { rows } },
      {
        onSuccess: (result) => {
          invalidate();
          setImportOpen(false);
          setImportText("");
          const parts = [
            `${result.added} added`,
            `${result.skipped + badLines} skipped`,
          ];
          const dupes = result.skippedHostnames.slice(0, 5).join(", ");
          toast({
            title: "Import complete",
            description:
              parts.join(", ") +
              (result.skippedHostnames.length
                ? ` — duplicates: ${dupes}${result.skippedHostnames.length > 5 ? "…" : ""}`
                : ""),
          });
        },
        onError: (err) =>
          toast({ title: "Import failed", description: err.message, variant: "destructive" }),
      },
    );
  };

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
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4 mr-1.5" /> Import CSV
            </Button>
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4 mr-1.5" /> Add competitor
            </Button>
          </div>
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
                  <SortableHeader label="Tracked on" sortKey="trackedOn" activeKey={sortKey} dir={sortDir} onSort={toggleSort} />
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
                    <TableCell>
                      {c.trackedOn.length === 0 ? (
                        <span className="text-muted-foreground text-sm">Not tracked</span>
                      ) : (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="secondary" className="cursor-default">
                              {c.trackedOn.length} {c.trackedOn.length === 1 ? "site" : "sites"}
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent>
                            <div className="max-w-[260px]">
                              {c.trackedOn.map((s) => s.websiteName).join(", ")}
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </TableCell>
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

      {/* Import CSV dialog */}
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) setImportText("");
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Import competitors from CSV</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              Columns: <code className="text-xs">name,url,location,state</code> (location and state
              optional; a header row is detected automatically). Competitors whose website hostname
              is already in the directory are skipped.
            </p>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                className="hidden"
                onChange={(e) => {
                  handleFileUpload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-1.5" /> Upload CSV file
              </Button>
            </div>
            <Textarea
              placeholder={"Or paste CSV here, e.g.\nCoastal Carts,coastalcarts.com,Ocean City,NJ"}
              className="min-h-[180px] font-mono text-xs"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            {importText.trim() && (
              <p className="text-xs text-muted-foreground">
                {importPreview.rows.length.toLocaleString()} row
                {importPreview.rows.length !== 1 ? "s" : ""} ready to import
                {importPreview.badLines > 0
                  ? ` · ${importPreview.badLines} line${importPreview.badLines !== 1 ? "s" : ""} missing name or URL will be skipped`
                  : ""}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleImport}
              disabled={importPreview.rows.length === 0 || importCompetitors.isPending}
            >
              {importCompetitors.isPending
                ? "Importing…"
                : `Import ${importPreview.rows.length > 0 ? importPreview.rows.length.toLocaleString() + " " : ""}competitor${importPreview.rows.length !== 1 ? "s" : ""}`}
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
