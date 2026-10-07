import { useRef, useState } from "react";
import { Link } from "wouter";
import NexusOrb, { useNexusLiveState } from "@/components/nexus/NexusOrb";
import VoiceConsole, { type VoiceConsoleControls } from "@/components/nexus/VoiceConsole";

export default function NexusConsole() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const voice = useRef<VoiceConsoleControls>(null);
  const { state } = useNexusLiveState();
  const busy = state !== "idle" && state !== "error";
  return <div className="nx-console flex min-h-dvh flex-col">
    <header className="flex items-center justify-between gap-3 px-4 py-3">
      <Link href="/dashboard" className="rounded border border-primary/40 px-3 py-2 text-sm text-primary" data-testid="link-back-dashboard">Back to full dashboard</Link>
      <Link href="/settings/nexus" className="rounded border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground" data-testid="link-voice-settings">Settings</Link>
    </header>
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-4 pb-8">
      <button
        type="button"
        aria-label="Tap NEXUS to start listening"
        title="Tap NEXUS to speak"
        data-testid="button-orb-listen"
        disabled={busy}
        onClick={() => voice.current?.startListening()}
        className="rounded-full p-2 transition-transform enabled:cursor-pointer enabled:hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:cursor-default"
      >
        <NexusOrb size={300} />
      </button>
      <div className="w-full max-w-md text-center [&_.flex]:justify-center">
        <VoiceConsole controlsRef={voice} conversationId={conversationId} onConversationCreated={setConversationId} compact />
      </div>
    </main>
    <footer className="flex justify-center gap-4 pb-4 text-[11px] text-muted-foreground/70">
      <span>Local voice engine</span>
      <Link href="/nexus/openclaw" className="hover:text-foreground" data-testid="link-openclaw">OpenClaw console</Link>
    </footer>
  </div>;
}
