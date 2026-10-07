import { AudioLines } from "lucide-react";
import { useActiveConversation, useNexusStatus } from "@/lib/nexus";
import { cn } from "@/lib/utils";
import NexusChat from "@/components/nexus/NexusChat";
import ConversationList from "@/components/nexus/ConversationList";

export default function Nexus() {
  const [activeId, setActiveId] = useActiveConversation();
  const status = useNexusStatus();
  const s = status.data;

  return (
    <div className="mx-auto flex h-[calc(100dvh-3.5rem-4rem)] min-h-[520px] max-w-6xl flex-col">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <AudioLines className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">NEXUS Assistant</h1>
            <p className="text-sm text-muted-foreground">Voice-ready portfolio copilot. Proposes, never writes without your approval.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className={cn("inline-flex items-center gap-1.5 rounded border px-2 py-1",
            status.isLoading ? "border-border text-muted-foreground" : s?.available ? "border-emerald-500/40 text-emerald-500" : "border-destructive/40 text-destructive")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", status.isLoading ? "bg-muted-foreground" : s?.available ? "bg-emerald-500" : "bg-destructive")} />
            {status.isLoading ? "Checking" : s?.available ? "Online" : "Offline"}
          </span>
          {s && <span className="rounded border border-border px-2 py-1 text-muted-foreground">{s.engine} / {s.model}</span>}
          {s && !s.canApprove && <span className="rounded border border-amber-500/40 px-2 py-1 text-amber-500">View only</span>}
        </div>
      </header>
      <div className="grid min-h-0 flex-1 gap-6 md:grid-cols-[240px_1fr]">
        <aside className="hidden min-h-0 md:block">
          <ConversationList activeId={activeId} onSelect={setActiveId} />
          {s && s.capabilities.length > 0 && (
            <div className="mt-4 hidden">{s.capabilities.join(", ")}</div>
          )}
        </aside>
        <section className="min-h-0">
          <NexusChat conversationId={activeId} onConversationCreated={setActiveId} />
        </section>
      </div>
    </div>
  );
}
