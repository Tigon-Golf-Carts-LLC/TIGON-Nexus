import { useRef, useState } from "react";
import { Link } from "wouter";
import NexusOrb, { useNexusLiveState } from "@/components/nexus/NexusOrb";
import VoiceConsole, { type VoiceConsoleControls } from "@/components/nexus/VoiceConsole";
import { MISSING_CHAT_NOTICE, useMissingNexusConversation } from "@/lib/nexus";

export default function NexusConsole() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const recovery = useMissingNexusConversation(conversationId, setConversationId);
  const [missingVoice, setMissingVoice] = useState(false);
  const [voiceSession, setVoiceSession] = useState(0);
  const voice = useRef<VoiceConsoleControls>(null);
  const { state } = useNexusLiveState();
  const busy = state !== "idle" && state !== "error";
  return <div className="nx-console flex min-h-dvh flex-col">
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <Link href="/dashboard" className="rounded border border-primary/40 px-3 py-2 text-sm text-primary" data-testid="link-back-dashboard">Back to full dashboard</Link>
      <Link href="/settings/nexus" className="rounded border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground" data-testid="link-voice-settings">Settings</Link>
    </header>
    <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-[12rem_minmax(0,1fr)_12rem]">
    <div className="hidden lg:block" aria-hidden="true" />
    <main className="flex min-w-0 flex-col items-center justify-center gap-8 px-4 pb-8">
      <button
        type="button"
        aria-label="Tap NEXUS to start listening"
        title="Tap NEXUS to speak"
        data-testid="button-orb-listen"
        disabled={busy}
        onClick={() => { if (!recovery.missing && !missingVoice) voice.current?.startListening(); }}
        className="max-[400px]:scale-[0.8] rounded-full p-2 transition-transform enabled:cursor-pointer enabled:hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:cursor-default"
      >
        <NexusOrb size={300} />
      </button>
      <div className="w-full max-w-md text-center [&_.flex]:justify-center">
        {(recovery.missing || missingVoice) && <div role="status" className="mb-3 rounded border border-amber-500/40 p-3 text-sm">
          <p>{MISSING_CHAT_NOTICE}</p>
          <button className="nx-btn mt-2 px-3 py-1" onClick={() => {
            recovery.startNew();
            setMissingVoice(false);
            // A failed first voice turn can leave both parent IDs null.
            // Remount explicitly to clear the child's transcript/error too.
            setVoiceSession(session => session + 1);
          }}>Start a new chat</button>
        </div>}
        <div hidden={recovery.missing || missingVoice}>
          <VoiceConsole key={voiceSession} controlsRef={voice} conversationId={conversationId} onConversationCreated={setConversationId} onConversationMissing={id => { recovery.recover(id); setMissingVoice(true); }} compact />
        </div>
      </div>
    </main>
    <aside aria-label="NEXUS console navigation" className="mb-4 mr-4 w-48 justify-self-end self-start rounded-md border border-border bg-background/70 p-3 lg:mr-0 lg:mt-6 lg:w-full lg:rounded-r-none">
      <nav aria-label="NEXUS tools">
        <Link href="/nexus/tools" className="mb-2 block rounded-md border border-primary/40 px-3 py-2 text-sm text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          All NEXUS tools
        </Link>
        <Link href="/nexus/google" className="mb-2 block rounded-md border border-primary/40 px-3 py-2 text-sm text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          My Gmail and Calendar
        </Link>
        <Link href="/nexus/openclaw" className="block rounded-md border border-primary/40 px-3 py-2 text-sm text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" data-testid="link-openclaw">
          OpenClaw settings
        </Link>
      </nav>
    </aside>
    </div>
    <footer className="flex flex-wrap justify-center gap-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-[11px] text-muted-foreground/70">
      <span>Local voice engine</span>
    </footer>
  </div>;
}
