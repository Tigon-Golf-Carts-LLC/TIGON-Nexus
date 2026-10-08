import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Maximize2, Plus, Orbit } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useActiveConversation, useNexusConversation } from "@/lib/nexus";
import NexusChat from "./NexusChat";
import NexusOrb from "./NexusOrb";
import "./nexus-console.css";

/** Header assistant button and its on-demand conversation panel. */
export default function NexusDock() {
  const [location, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useActiveConversation();
  const conv = useNexusConversation(activeId);

  // Route changes must not leave a hidden conversation (or microphone) running.
  useEffect(() => setOpen(false), [location]);

  if (location.startsWith("/nexus")) return null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <button
        type="button"
        onClick={() => navigate("/nexus/console")}
        aria-label="Open NEXUS assistant"
        data-testid="button-open-nexus-dock"
        className="mr-2 sm:mr-3 inline-flex h-10 sm:h-9 shrink-0 items-center gap-2 rounded-md border border-primary/40 px-2.5 sm:px-3 text-sm font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Orbit className="h-4 w-4" aria-hidden="true" />
        <span className="hidden min-[400px]:inline">NEXUS</span>
      </button>
        <SheetContent side="right" data-nexus-dock="" className="nx-console flex h-dvh w-full flex-col gap-0 border-l border-[hsl(186_60%_40%/0.4)] p-0 sm:h-full sm:max-w-md">
          <SheetHeader className="shrink-0 border-b border-[hsl(186_60%_40%/0.3)] px-4 py-3 text-left">
            <div className="flex items-center gap-3 pr-6">
              <NexusOrb size={44} showLabel={false} />
              <div className="min-w-0 flex-1">
                <SheetTitle className="nx-display text-sm font-bold uppercase tracking-[0.3em] text-[hsl(186_30%_88%)]">NEXUS</SheetTitle>
                <SheetDescription className="nx-dim truncate text-xs">
                  {activeId ? conv.data?.title ?? "Loading conversation" : "New conversation"}
                </SheetDescription>
              </div>
              <button className="nx-ghost flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center" aria-label="New conversation" data-testid="button-dock-new" onClick={() => setActiveId(null)}>
                <Plus className="h-4 w-4" />
              </button>
              <Link href="/nexus" onClick={() => setOpen(false)} aria-label="Open full view" data-testid="link-dock-full" className="nx-ghost flex h-8 w-8 items-center justify-center">
                <Maximize2 className="h-4 w-4" />
              </Link>
            </div>
          </SheetHeader>
          <div data-nexus-dock-body="" className="flex-1 min-h-0 overflow-y-auto px-3 pb-3">
            {open && <NexusChat compact conversationId={activeId} onConversationCreated={setActiveId} />}
          </div>
        </SheetContent>
      </Sheet>
  );
}
