import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Send, RotateCcw, AlertCircle, Info } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useCreateNexusConversation,
  useDecideNexusAction,
  useNexusConversation,
  useNexusStatus,
  useSendNexusMessage,
  useMissingNexusConversation,
  isMissingConversation,
  confirmMissingConversation,
  MISSING_CHAT_NOTICE,
} from "@/lib/nexus";
import VoiceConsole from "@/components/nexus/VoiceConsole";
import ProposalCard from "./ProposalCard";
import "./nexus-console.css";

const SUGGESTIONS = [
  "Which websites have open alerts right now?",
  "Summarize the strategy notes for our flagship site.",
  "Propose a sharper strategy for our weakest website.",
];

type ExtStatus = { localAvailable?: boolean; claudeAvailable?: boolean };

export default function NexusChat({
  conversationId,
  onConversationCreated,
  compact,
}: {
  conversationId: string | null;
  onConversationCreated: (id: string | null) => void;
  compact?: boolean;
}) {
  const [location] = useLocation();
  const status = useNexusStatus();
  const conv = useNexusConversation(conversationId);
  const create = useCreateNexusConversation();
  const send = useSendNexusMessage();
  const decide = useDecideNexusAction();
  const recovery = useMissingNexusConversation(conversationId, onConversationCreated);

  const [draft, setDraft] = useState("");
  const [provider, setProvider] = useState<"local" | "claude">("local");
  const [failed, setFailed] = useState<{ content: string; error: string } | null>(null);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [consent, setConsent] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const messages = recovery.missing || isMissingConversation(conv.error) ? [] : conv.data?.messages ?? [];
  const canApprove = !!status.data?.canApprove;
  const available = status.data?.available !== false;
  const ext = (status.data ?? {}) as ExtStatus;
  const providerDown = provider === "local" ? ext.localAvailable === false : ext.claudeAvailable === false;
  const busy = send.isPending || create.isPending;

  useEffect(() => {
    if (!recovery.missing) return;
    setConsent(null);
    setDecisionError(null);
    if (failed) setDraft(current => current ? `${failed.content}\n${current}` : failed.content);
    setFailed(null);
  }, [recovery.missing, failed]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("nexus:chat-state", { detail: { busy } }));
  }, [busy]);
  useEffect(() => () => { window.dispatchEvent(new CustomEvent("nexus:chat-state", { detail: { busy: false } })); }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pendingText, failed]);

  const doSend = async (content: string, prov: "local" | "claude") => {
    setFailed(null);
    setPendingText(content);
    setDraft("");
    try {
      let id = conversationId;
      if (!id) {
        const c = await create.mutateAsync("New conversation");
        id = c.id;
        onConversationCreated(id);
      }
      await send.mutateAsync({ id, content, pagePath: location, provider: prov, confirmPaid: prov === "claude" });
    } catch (e) {
      if (conversationId && await confirmMissingConversation(conversationId, e)) {
        setDraft(current => current ? `${content}\n${current}` : content);
        recovery.recover(conversationId);
      } else {
        setFailed({ content, error: e instanceof Error ? e.message : "Something went wrong." });
      }
    } finally {
      setPendingText(null);
    }
  };

  // Every Claude send (including retries) requires fresh consent.
  const submit = (content: string) => {
    const text = content.trim();
    if (!text || busy || recovery.missing) return;
    if (provider === "claude") { setConsent(text); return; }
    void doSend(text, "local");
  };

  const onDecide = (actionId: string, decision: "approve" | "reject") => {
    if (!conversationId) return;
    setDecisionError(null);
    decide.mutate(
      { id: conversationId, actionId, decision },
      { onError: (e) => {
        setDecisionError(e instanceof Error ? e.message : "Decision failed.");
        if (isMissingConversation(e)) void conv.refetch();
      } },
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className={cn("flex flex-wrap items-center gap-2", compact && "pt-3")}>
        <span className="nx-label">Text brain</span>
        <div className="flex gap-1" role="radiogroup" aria-label="NEXUS brain">
          {(["local", "claude"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={provider === p}
              aria-pressed={provider === p}
              data-paid={p === "claude"}
              disabled={busy || !!consent}
              onClick={() => setProvider(p)}
              data-testid={`button-provider-${p}`}
              className="nx-ghost nx-mono px-2.5 py-1 text-[11px] uppercase tracking-wider"
            >
              {p === "local" ? "Local / free" : "Claude / paid"}
            </button>
          ))}
        </div>
      </div>
      <p className="nx-dim text-[11px] leading-snug">
        {provider === "local"
          ? "Small CPU model on this server. Read-only advice from a limited snapshot. No AI API fees; hosting costs still apply. No paid fallback."
          : "Claude Sonnet via Replit AI credits. You confirm each message. Business changes still need separate approval."}
        {providerDown && <span className="ml-1 text-[hsl(0_80%_66%)]">This brain is currently unavailable.</span>}
      </p>

      <div ref={scrollRef} className={cn("flex-1 min-h-[240px] overflow-y-auto rounded border border-[hsl(var(--nx-line)/0.2)] bg-[hsl(200_50%_3%/0.5)]", compact ? "p-3" : "p-3 md:p-4")} aria-live="polite" data-testid="list-nexus-messages">
        {conversationId && conv.isLoading && (
          <div className="space-y-4">
            <Skeleton className="ml-auto h-10 w-2/3 bg-cyan-900/30" />
            <Skeleton className="h-24 w-4/5 bg-cyan-900/30" />
          </div>
        )}
        {recovery.missing && (
          <div role="status" className="rounded border border-amber-500/40 p-3 text-sm">
            <p>{MISSING_CHAT_NOTICE}</p>
            <button type="button" className="nx-btn mt-2 px-3 py-1" onClick={recovery.startNew}>Start a new chat</button>
          </div>
        )}
        {conversationId && conv.isError && !isMissingConversation(conv.error) && (
          <div className="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
            Could not load this conversation. {conv.error instanceof Error ? conv.error.message : ""}
            <button className="nx-ghost ml-2 inline-flex items-center px-2 py-0.5 text-xs" onClick={() => conv.refetch()} data-testid="button-retry-conversation">
              <RotateCcw className="mr-1 h-3 w-3" /> Retry
            </button>
          </div>
        )}
        {!conversationId && !pendingText && !recovery.missing && (
          <div className={cn("nx-rise flex flex-col justify-center", compact ? "py-3" : "py-6")}>
            <p className="nx-label">Awaiting command</p>
            <h2 className={cn("nx-display mt-2 font-bold uppercase", compact ? "text-lg" : "text-2xl md:text-3xl")}>
              Ask about the portfolio.<br /><span className="nx-cyan">Approve every change.</span>
            </h2>
            <p className="nx-dim mt-2 max-w-lg text-sm">NEXUS reads your portfolio and can search your connected Gmail and Calendar. Try “search my email for invoices”, “check my calendar”, or “Google email help”. Google searches and draft preparation use no paid AI. Changes require review and explicit confirmation.</p>
            <div className="mt-4 flex flex-col gap-2">
              {SUGGESTIONS.map((s, i) => (
                <button key={s} onClick={() => setDraft(s)} data-testid={`button-suggestion-${i}`} className="nx-ghost px-3 py-2 text-left text-sm">
                  <span className="nx-mono nx-cyan mr-2 text-[10px]">0{i + 1}</span>{s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-4">
          {messages.map((m, i) => (
            <div key={i} className={cn("nx-rise flex", m.role === "user" ? "justify-end" : "justify-start")} data-testid={`row-message-${i}`}>
              <div className={cn(m.role === "user" ? "max-w-[85%]" : "w-full max-w-[95%]")}>
                <div className={cn("px-3 py-2 text-sm", m.role === "user" ? "nx-msg-user" : "nx-msg-ai")}>
                  <p className={cn("whitespace-pre-wrap break-words leading-relaxed", m.content === "[Voice message]" && "nx-mono text-xs opacity-80")}>{m.content}</p>
                  {m.sources?.length ? <ul className="mt-2 space-y-1">{m.sources.map((source, n) => <li key={n}><a className="underline text-primary break-words" href={source.url} target="_blank" rel="noopener noreferrer">Open source: {source.title}</a></li>)}</ul> : null}
                </div>
                <p className={cn("nx-mono nx-dim mt-1 px-1 text-[10px] uppercase tracking-wider", m.role === "user" && "text-right")}>
                  {m.role === "assistant" ? "NEXUS" : "You"} / {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </p>
                {m.proposal && (
                  <ProposalCard proposal={m.proposal} canApprove={canApprove} busy={decide.isPending} compact={compact} onDecide={(d) => onDecide(m.proposal!.id, d)} />
                )}
              </div>
            </div>
          ))}
          {pendingText && (
            <>
              <div className="flex justify-end"><div className="nx-msg-user max-w-[85%] px-3 py-2 text-sm opacity-70">{pendingText}</div></div>
              <div className="nx-msg-ai nx-mono flex items-center gap-2 px-3 py-2 text-xs uppercase tracking-widest nx-cyan" data-testid="status-thinking">
                <span className="flex gap-1">
                  {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" style={{ animationDelay: `${d}ms` }} />)}
                </span>
                NEXUS is thinking
              </div>
            </>
          )}
          {failed && (
            <div className="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm" data-testid="status-send-failed">
              <p className="flex items-center gap-1.5 font-medium text-red-300"><AlertCircle className="h-4 w-4" /> Message not delivered</p>
              <p className="nx-dim mt-1">{failed.error}</p>
              <p className="nx-dim mt-1 truncate text-xs">"{failed.content}"</p>
              <div className="mt-2 flex gap-2">
                <button className="nx-btn inline-flex items-center px-2.5 py-1 text-xs font-semibold" onClick={() => submit(failed.content)} data-testid="button-retry-send">
                  <RotateCcw className="mr-1 h-3 w-3" /> Retry
                </button>
                <button className="nx-ghost px-2.5 py-1 text-xs" onClick={() => { setDraft(failed.content); setFailed(null); }} data-testid="button-edit-failed">Edit</button>
              </div>
            </div>
          )}
          {decisionError && <p className="rounded border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-300">{decisionError}</p>}
        </div>
      </div>

      {consent && (
        <div className="rounded border border-[hsl(var(--nx-amber)/0.5)] bg-[hsl(var(--nx-amber)/0.08)] p-3 text-sm" role="alertdialog" aria-label="AI cost notice" data-testid="dialog-claude-consent">
          <p className="flex items-center gap-1.5 font-medium text-[hsl(var(--nx-amber))]"><Info className="h-4 w-4" /> Paid message confirmation</p>
          <p className="nx-dim mt-1 text-xs">This text uses paid Claude Sonnet through Replit AI credits. Approve this charge for this message only. Your request and a portfolio snapshot will be sent to the provider. Local text has no AI API fees.</p>
          <div className="mt-2 flex gap-2">
            <button className="nx-btn px-2.5 py-1 text-xs font-semibold" data-testid="button-approve-paid" onClick={() => { const t = consent; setConsent(null); void doSend(t, "claude"); }}>Approve paid message</button>
            <button className="nx-ghost px-2.5 py-1 text-xs" data-testid="button-cancel-paid" onClick={() => { setDraft(consent); setConsent(null); }}>Cancel</button>
          </div>
        </div>
      )}

      {status.data && !available && <p className="text-xs text-red-300">NEXUS is currently unavailable. History remains readable.</p>}
      {status.isError && <p className="text-xs text-red-300">Could not reach NEXUS status.</p>}

      <form onSubmit={(e) => { e.preventDefault(); submit(draft); }} className="nx-input nx-composer flex items-end gap-2 p-1.5">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(draft); } }}
          placeholder="Command NEXUS: websites, alerts, strategy..."
          aria-label="Message NEXUS"
          data-testid="input-nexus-message"
          rows={compact ? 2 : 2}
          className="min-h-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-base sm:text-sm outline-none placeholder:text-[hsl(var(--nx-dim))]"
        />
        <button type="submit" className="nx-btn flex h-11 w-11 shrink-0 sm:h-9 sm:w-9 items-center justify-center" disabled={!draft.trim() || busy || !available || !!consent || recovery.missing} aria-label="Send message" data-testid="button-send-message">
          <Send className="h-4 w-4" />
        </button>
      </form>

      <div className="rounded border border-[hsl(var(--nx-line)/0.25)] p-2">
        <p className="nx-mono nx-dim mb-1.5 text-[10px] uppercase tracking-wider">Voice / local brain, read-only. Local speech has no API fee; keep this tab open.</p>
        <div hidden={recovery.missing}>
          <VoiceConsole conversationId={conversationId} onConversationCreated={onConversationCreated} onConversationMissing={recovery.recover} compact={compact} />
        </div>
      </div>
    </div>
  );
}
