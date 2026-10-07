import { useState } from "react";
import { Plus, Trash2, MessageSquare, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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
import { cn } from "@/lib/utils";
import { useDeleteNexusConversation, useNexusConversations } from "@/lib/nexus";
import { useToast } from "@/hooks/use-toast";

export default function ConversationList({
  activeId,
  onSelect,
}: {
  activeId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const list = useNexusConversations();
  const del = useDeleteNexusConversation();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState<{ id: string; title: string } | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Button onClick={() => onSelect(null)} className="mb-3 w-full justify-start" variant="outline">
        <Plus className="mr-2 h-4 w-4" /> New conversation
      </Button>
      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">History</p>
      <div className="flex-1 min-h-0 space-y-1 overflow-y-auto">
        {list.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-11 w-full" />)}
        {list.isError && (
          <div className="text-xs text-destructive">
            Could not load history.
            <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => list.refetch()}>
              <RotateCcw className="mr-1 h-3 w-3" /> Retry
            </Button>
          </div>
        )}
        {list.data?.length === 0 && (
          <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            <MessageSquare className="mx-auto mb-2 h-5 w-5 opacity-50" />
            No conversations yet. Your history is saved here.
          </div>
        )}
        {list.data?.map((c) => (
          <div
            key={c.id}
            className={cn(
              "group flex items-center gap-1 rounded-md border-l-2 transition-colors",
              c.id === activeId ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted/50",
            )}
          >
            <button className="min-w-0 flex-1 px-2 py-1.5 text-left" onClick={() => onSelect(c.id)}>
              <p className="truncate text-sm">{c.title || "Untitled"}</p>
              <p className="font-mono text-[10px] text-muted-foreground">{new Date(c.updatedAt).toLocaleString()}</p>
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 opacity-60 group-hover:opacity-100"
              aria-label={`Delete ${c.title}`}
              onClick={() => setConfirm({ id: c.id, title: c.title })}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>
      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              "{confirm?.title}" and its messages will be permanently removed. Approved changes already applied are not undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!confirm) return;
                const id = confirm.id;
                del.mutate(id, {
                  onSuccess: () => { if (id === activeId) onSelect(null); },
                  onError: (e) => toast({ title: "Delete failed", description: e instanceof Error ? e.message : undefined, variant: "destructive" }),
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
