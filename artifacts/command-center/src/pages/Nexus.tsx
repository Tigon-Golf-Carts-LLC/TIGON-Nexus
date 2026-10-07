import { useActiveConversation, useNexusStatus } from "@/lib/nexus";
import NexusChat from "@/components/nexus/NexusChat";
import ConversationList from "@/components/nexus/ConversationList";
import NexusOrb from "@/components/nexus/NexusOrb";
import { Link } from "wouter";
import "@/components/nexus/nexus-console.css";

type ExtStatus = { localAvailable?: boolean; claudeAvailable?: boolean; localVoiceAvailable?: boolean };

function Chip({ label, value, testId }: { label: string; value: boolean | undefined; testId: string }) {
  const tone = value === undefined ? "dim" : value ? "ok" : "off";
  return (
    <span className="nx-chip" data-tone={tone} data-testid={testId}>
      <span className="nx-dot" /> {label} {value === undefined ? "unknown" : value ? "ready" : "unavailable"}
    </span>
  );
}

export default function Nexus() {
  const [activeId, setActiveId] = useActiveConversation();
  const status = useNexusStatus();
  const s = status.data;
  const ext = (s ?? {}) as ExtStatus;

  return (
    <div className="nx-console -mx-4 -my-4 min-h-[calc(100dvh-3.5rem)] px-4 py-5 md:-mx-6 md:px-6">
      <div className="mx-auto flex max-w-7xl flex-col gap-4">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[hsl(var(--nx-line)/0.3)] pb-4">
          <div>
            <p className="nx-label">Portfolio command console</p>
            <h1 className="nx-display mt-1 text-3xl font-bold uppercase md:text-4xl">
              NEXUS <span className="nx-cyan">Console</span>
            </h1>
            <p className="nx-dim mt-1 max-w-xl text-sm">Read-only copilot. Proposes changes; nothing is written without your approval.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {status.isLoading ? (
              <span className="nx-chip" data-tone="dim">Checking status</span>
            ) : status.isError ? (
              <span className="nx-chip" data-tone="off" data-testid="status-nexus-error">Status unreachable</span>
            ) : (
              <>
                <span className="nx-chip" data-tone={s?.available ? "ok" : "off"} data-testid="status-nexus-online">
                  <span className="nx-dot" /> {s?.available ? "Service online" : "Service offline"}
                </span>
                {s?.canApprove === false && <span className="nx-chip" data-tone="warn">View only</span>}
              </>
            )}
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-[260px_1fr_280px]">
          <aside className="order-2 flex flex-col gap-4 lg:order-1">
            <div className="nx-panel p-3">
              <p className="nx-label mb-2">History</p>
              <div className="max-h-[50vh] overflow-y-auto lg:max-h-[60vh]">
                <ConversationList activeId={activeId} onSelect={setActiveId} />
              </div>
            </div>
          </aside>

          <section className="order-1 min-w-0 lg:order-2">
            <Link href="/nexus/console" aria-label="Open dedicated NEXUS console" className="nx-panel flex flex-col items-center p-4 md:hidden">
              <NexusOrb size={150} />
              <span className="nx-label mt-2">Open full console ↗</span>
            </Link>
            <div className="nx-panel mt-4 flex min-h-[70dvh] flex-col p-3 md:mt-0 lg:h-[calc(100dvh-14rem)] lg:min-h-[560px]">
              <NexusChat conversationId={activeId} onConversationCreated={setActiveId} />
            </div>
          </section>

          <aside className="order-3 flex flex-col gap-4">
            <Link href="/nexus/console" aria-label="Open dedicated NEXUS console" className="nx-panel hidden flex-col items-center p-5 md:flex">
              <NexusOrb size={210} />
              <span className="nx-label mt-2">Open full console ↗</span>
            </Link>
            <div className="nx-panel p-4">
              <p className="nx-label mb-3">Systems</p>
              {s ? (
                <div className="flex flex-col items-start gap-2">
                  <Chip label="Local brain" value={ext.localAvailable} testId="status-local-brain" />
                  <Chip label="Claude" value={ext.claudeAvailable} testId="status-claude" />
                  <Chip label="Local voice" value={ext.localVoiceAvailable} testId="status-local-voice" />
                  <p className="nx-mono nx-dim mt-2 break-all text-[11px]">{s.engine} / {s.model}</p>
                </div>
              ) : (
                <p className="nx-dim text-xs">{status.isError ? "Could not reach NEXUS status." : "Checking..."}</p>
              )}
            </div>
            <div className="nx-panel p-4 text-xs leading-relaxed">
              <p className="nx-label mb-2">Privacy</p>
              <p className="nx-dim">Local speech runs in your browser and on this server: no API fee. Keep this tab open while listening. Claude text sends your message and a portfolio snapshot to Anthropic, only after you approve each message.</p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
