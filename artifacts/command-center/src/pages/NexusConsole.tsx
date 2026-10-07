import { useState } from "react";
import { Link } from "wouter";
import NexusOrb from "@/components/nexus/NexusOrb";
import VoiceConsole from "@/components/nexus/VoiceConsole";

export default function NexusConsole() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  return <div className="nx-console flex min-h-dvh flex-col">
    <header className="flex items-center justify-between gap-3 px-4 py-3">
      <Link href="/dashboard" className="rounded border border-primary/40 px-3 py-2 text-sm text-primary" data-testid="link-back-dashboard">Back to full dashboard</Link>
      <Link href="/settings/nexus" className="rounded border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground" data-testid="link-voice-settings">Settings</Link>
    </header>
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-4 pb-8">
      <NexusOrb size={300} />
      <div className="w-full max-w-md text-center [&_.flex]:justify-center">
        <VoiceConsole conversationId={conversationId} onConversationCreated={setConversationId} compact />
      </div>
    </main>
    <footer className="flex justify-center gap-4 pb-4 text-[11px] text-muted-foreground/70">
      <span>Local voice engine</span>
      <Link href="/nexus/openclaw" className="hover:text-foreground" data-testid="link-openclaw">OpenClaw console</Link>
    </footer>
  </div>;
}
