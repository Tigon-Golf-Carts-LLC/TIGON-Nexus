import { useState } from "react";
import { Link, useLocation } from "wouter";
import { AudioLines, Maximize2, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useActiveConversation, useNexusConversation } from "@/lib/nexus";
import NexusChat from "./NexusChat";

/** Persistent compact assistant available across the authenticated layout. */
export default function NexusDock() {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useActiveConversation();
  const conv = useNexusConversation(activeId);

  if (location.startsWith("/nexus")) return null;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Open NEXUS assistant"
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full border border-primary/40 bg-card py-2 pl-2 pr-4 shadow-lg transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <AudioLines className="h-4 w-4" />
        </span>
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.2em]">Nexus</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b border-border px-4 py-3 text-left">
            <div className="flex items-center justify-between gap-2 pr-6">
              <div className="min-w-0">
                <SheetTitle className="font-mono text-sm uppercase tracking-[0.2em]">NEXUS</SheetTitle>
                <SheetDescription className="truncate text-xs">
                  {activeId ? conv.data?.title ?? "Loading conversation" : "New conversation"}
                </SheetDescription>
              </div>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="New conversation" onClick={() => setActiveId(null)}>
                  <Plus className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" asChild aria-label="Open full view">
                  <Link href="/nexus" onClick={() => setOpen(false)}>
                    <Maximize2 className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            </div>
          </SheetHeader>
          <div className="flex-1 min-h-0">
            {open && <NexusChat compact conversationId={activeId} onConversationCreated={setActiveId} />}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
