import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Mic, Send, Square, RotateCcw, AlertCircle, Info, X, Play, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useCreateNexusConversation,
  useDecideNexusAction,
  useNexusConversation,
  useNexusStatus,
  useSendNexusMessage,
  useSendNexusVoice,
} from "@/lib/nexus";
import { MAX_SECONDS, useReplyAudio, useVoiceRecorder } from "@/hooks/use-nexus-voice";
import ProposalCard from "./ProposalCard";

const SUGGESTIONS = [
  "Which websites have open alerts right now?",
  "Summarize the strategy notes for our flagship site.",
  "Propose a sharper strategy for our weakest website.",
];

export default function NexusChat({
  conversationId,
  onConversationCreated,
  compact,
}: {
  conversationId: string | null;
  onConversationCreated: (id: string) => void;
  compact?: boolean;
}) {
  const [location] = useLocation();
  const status = useNexusStatus();
  const conv = useNexusConversation(conversationId);
  const create = useCreateNexusConversation();
  const send = useSendNexusMessage();
  const decide = useDecideNexusAction();

  const [draft, setDraft] = useState("");
  const [provider, setProvider] = useState<"local" | "claude">("local");
  const [failed, setFailed] = useState<{ content: string; error: string } | null>(null);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [showCost, setShowCost] = useState<null | "text" | "voice">(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const sendVoice = useSendNexusVoice();
  const recorder = useVoiceRecorder();
  const reply = useReplyAudio();

  const messages = conv.data?.messages ?? [];
  const canApprove = !!status.data?.canApprove;
  const available = status.data?.available !== false;
  const busy = send.isPending || create.isPending || sendVoice.isPending;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pendingText, failed]);

  const doSend = async (content: string) => {
    setFailed(null);
    setPendingText(content);
    setDraft("");
    try {
      let id = conversationId;
      if (!id) {
        const c = await create.mutateAsync(content.slice(0, 60));
        id = c.id;
        onConversationCreated(id);
      }
      await send.mutateAsync({ id, content, pagePath: location, provider, confirmPaid: provider === "claude" });
    } catch (e) {
      setFailed({ content, error: e instanceof Error ? e.message : "Something went wrong." });
    } finally {
      setPendingText(null);
    }
  };

  const ensureConversation = async (title: string) => {
    if (conversationId) return conversationId;
    const c = await create.mutateAsync(title);
    onConversationCreated(c.id);
    return c.id;
  };

  const doSendVoice = async () => {
    const clip = recorder.clip;
    if (!clip) return;
    setVoiceError(null);
    reply.clear();
    try {
      const id = await ensureConversation("Voice conversation");
      const r = await sendVoice.mutateAsync({ id, audio: clip.base64, pagePath: location });
      recorder.cancel();
      if (r.audio?.data) reply.load(r.audio.data);
    } catch (e) {
      setVoiceError(e instanceof Error ? e.message : "Voice message failed.");
    }
  };

  const submitVoice = () => {
    if (!recorder.clip || busy) return;
    setShowCost("voice");
  };

  const submit = (content: string) => {
    const text = content.trim();
    if (!text || busy) return;
    if (provider === "claude") {
      setDraft(text);
      setShowCost("text");
      return;
    }
    void doSend(text);
  };

  const onDecide = (actionId: string, decision: "approve" | "reject") => {
    if (!conversationId) return;
    setDecisionError(null);
    decide.mutate(
      { id: conversationId, actionId, decision },
      { onError: (e) => setDecisionError(e instanceof Error ? e.message : "Decision failed.") },
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 rounded border border-border p-3">
        <label className="text-sm">Brain
          <select aria-label="NEXUS brain" className="ml-3 rounded border border-border bg-background p-2" disabled={busy || !!showCost} value={provider} onChange={e => setProvider(e.target.value as "local" | "claude")}>
            <option value="local">Local — no AI API fees</option>
            <option value="claude">Claude — paid, confirm each message</option>
          </select>
        </label>
        <p className="text-xs text-muted-foreground">{provider === "local" ? "Small CPU model on this server. Read-only advice from a limited snapshot; less capable than Claude. Hosting costs still apply. No paid fallback." : "Claude Sonnet processes text through Replit AI credits. Business changes still require separate approval."}</p>
        <p className="text-xs text-muted-foreground">Voice currently uses paid OpenAI speech-to-speech, not Claude or the local model. Each voice send requires confirmation. Free local voice and wake-name listening are not enabled.</p>
      </div>
      <div ref={scrollRef} className={cn("flex-1 min-h-0 overflow-y-auto", compact ? "px-3 py-3" : "px-1 py-4")} aria-live="polite">
        {conversationId && conv.isLoading && (
          <div className="space-y-4">
            <Skeleton className="ml-auto h-10 w-2/3" />
            <Skeleton className="h-24 w-4/5" />
          </div>
        )}
        {conversationId && conv.isError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            Could not load this conversation. {conv.error instanceof Error ? conv.error.message : ""}
            <Button size="sm" variant="outline" className="ml-2 h-7" onClick={() => conv.refetch()}>
              <RotateCcw className="mr-1 h-3 w-3" /> Retry
            </Button>
          </div>
        )}
        {!conversationId && !pendingText && (
          <div className={cn("flex flex-col justify-center", compact ? "py-6" : "min-h-[40vh] py-10")}>
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-primary">NEXUS / ready</p>
            <h2 className={cn("mt-2 font-bold tracking-tight", compact ? "text-lg" : "text-3xl")}>
              Ask about the portfolio. Approve every change.
            </h2>
            <p className="mt-2 max-w-lg text-sm text-muted-foreground">
              NEXUS reads a snapshot of your websites and alerts. It can propose strategy updates or alert resolutions, and nothing is written until you approve it.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => setDraft(s)}
                  className="rounded-md border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-4">
          {messages.map((m, i) => {
            return (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn(m.role === "user" ? "max-w-[85%]" : "w-full max-w-[95%]")}>
                  <div
                    className={cn(
                      "rounded-md px-3 py-2 text-sm",
                      m.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "border-l-2 border-primary bg-muted/40",
                    )}
                  >
                    <p className={cn("whitespace-pre-wrap break-words leading-relaxed", m.content === "[Voice message]" && "font-mono text-xs opacity-90")}>{m.content === "[Voice message]" ? "[Voice message]" : m.content}</p>
                  </div>
                  <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-muted-foreground">
                    <span className="font-mono">
                      {m.role === "assistant" ? "NEXUS" : "You"} ·{" "}
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  {m.proposal && (
                    <ProposalCard
                      proposal={m.proposal}
                      canApprove={canApprove}
                      busy={decide.isPending}
                      compact={compact}
                      onDecide={(d) => onDecide(m.proposal!.id, d)}
                    />
                  )}
                </div>
              </div>
            );
          })}
          {pendingText && (
            <>
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-md bg-primary/70 px-3 py-2 text-sm text-primary-foreground">{pendingText}</div>
              </div>
              <div className="flex items-center gap-2 border-l-2 border-primary/50 bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                <span className="flex gap-1">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:300ms]" />
                </span>
                NEXUS is thinking
              </div>
            </>
          )}
          {failed && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
              <p className="flex items-center gap-1.5 font-medium text-destructive">
                <AlertCircle className="h-4 w-4" /> Message not delivered
              </p>
              <p className="mt-1 text-muted-foreground">{failed.error}</p>
              <p className="mt-1 truncate text-xs text-muted-foreground">"{failed.content}"</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" className="h-7" onClick={() => submit(failed.content)}>
                  <RotateCcw className="mr-1 h-3 w-3" /> Retry
                </Button>
                <Button size="sm" variant="ghost" className="h-7" onClick={() => { setDraft(failed.content); setFailed(null); }}>
                  Edit
                </Button>
              </div>
            </div>
          )}
          {decisionError && (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{decisionError}</p>
          )}
        </div>
      </div>

      {showCost && (
        <div className={cn("mx-1 mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm", compact && "mx-3")} role="alertdialog" aria-label="AI cost notice">
          <p className="flex items-center gap-1.5 font-medium"><Info className="h-4 w-4 text-amber-500" /> Before your first message</p>
          <p className="mt-1 text-muted-foreground">
            {showCost === "voice" ? "This voice message uses paid OpenAI speech-to-speech, not the local model or Claude." : "This text message uses paid Claude Sonnet through Replit AI credits."} Approve this charge only for this message. Your request and a portfolio snapshot will be sent to the provider. Local text chat has no AI API fees.
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="h-7" onClick={() => { const mode = showCost; setShowCost(null); if (mode === "voice") void doSendVoice(); else void doSend(draft.trim()); }}>
              Approve paid message
            </Button>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => setShowCost(null)}>Cancel</Button>
          </div>
        </div>
      )}

      <div className={cn("border-t border-border pt-2", compact ? "px-3 pb-3" : "pb-1")}>
        {status.data && !available && (
          <p className="mb-2 text-xs text-destructive">NEXUS is currently unavailable. History remains readable.</p>
        )}
        {status.isError && <p className="mb-2 text-xs text-destructive">Could not reach NEXUS status.</p>}
        <VoicePanel
          recorder={recorder}
          reply={reply}
          sending={sendVoice.isPending}
          error={voiceError}
          disabled={busy || !available}
          onSend={submitVoice}
          compact={compact}
        />
        <form
          onSubmit={(e) => { e.preventDefault(); submit(draft); }}
          className="flex items-end gap-2 rounded-md border border-border bg-card p-1.5 focus-within:border-primary/60"
        >
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(draft); }
            }}
            placeholder="Ask NEXUS about websites, alerts, strategy..."
            aria-label="Message NEXUS"
            rows={compact ? 2 : 3}
            className="min-h-0 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
          <div className="flex flex-col gap-1">
            <Button type="submit" size="icon" className="h-8 w-8" disabled={!draft.trim() || busy || !available} aria-label="Send message">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function VoicePanel({
  recorder,
  reply,
  sending,
  error,
  disabled,
  onSend,
  compact,
}: {
  recorder: ReturnType<typeof useVoiceRecorder>;
  reply: ReturnType<typeof useReplyAudio>;
  sending: boolean;
  error: string | null;
  disabled: boolean;
  onSend: () => void;
  compact?: boolean;
}) {
  const { state, seconds, clip } = recorder;
  const pct = Math.min(100, (seconds / MAX_SECONDS) * 100);
  return (
    <div className="mb-2 rounded-md border border-border bg-muted/20 p-2">
      <div className="flex flex-wrap items-center gap-2">
        {state === "idle" || state === "requesting" ? (
          <Button type="button" size="sm" variant="outline" className="h-8" disabled={!recorder.supported || disabled || state === "requesting"} onClick={() => void recorder.start()}>
            <Mic className="mr-1.5 h-3.5 w-3.5" /> {state === "requesting" ? "Allow microphone..." : "Record voice"}
          </Button>
        ) : state === "recording" ? (
          <>
            <Button type="button" size="sm" variant="destructive" className="h-8" onClick={recorder.stop}>
              <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
            </Button>
            <div className="flex min-w-[120px] flex-1 items-center gap-2">
              <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
              <div className="h-1 flex-1 overflow-hidden rounded bg-border">
                <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
              </div>
              <span className="font-mono text-[11px] tabular-nums">{seconds}s / {MAX_SECONDS}s</span>
            </div>
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancel recording" onClick={recorder.cancel}>
              <X className="h-4 w-4" />
            </Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" className="h-8" disabled={disabled || sending} onClick={onSend}>
              <Send className="mr-1.5 h-3.5 w-3.5" /> {sending ? "Sending voice..." : "Send voice"}
            </Button>
            <span className="font-mono text-[11px] text-muted-foreground">
              {clip?.seconds}s · {clip ? (clip.bytes / 1024).toFixed(0) : 0} KB
            </span>
            <Button type="button" size="sm" variant="ghost" className="h-8" disabled={sending} onClick={recorder.cancel}>
              Discard
            </Button>
          </>
        )}
        {reply.hasAudio && (
          <div className="ml-auto flex items-center gap-1">
            {reply.state === "playing" ? (
              <Button type="button" size="sm" variant="ghost" className="h-8" onClick={reply.stop}>
                <Square className="mr-1 h-3.5 w-3.5" /> Stop reply
              </Button>
            ) : reply.state === "blocked" ? (
              <Button type="button" size="sm" className="h-8" onClick={reply.play}>
                <Play className="mr-1 h-3.5 w-3.5" /> Play reply
              </Button>
            ) : (
              <Button type="button" size="sm" variant="ghost" className="h-8" onClick={reply.play}>
                <Volume2 className="mr-1 h-3.5 w-3.5" /> Replay
              </Button>
            )}
          </div>
        )}
      </div>
      {reply.state === "blocked" && <p className="mt-1.5 text-xs text-amber-500">Your browser blocked autoplay. Press Play reply to listen.</p>}
      {reply.state === "error" && <p className="mt-1.5 text-xs text-destructive">The audio reply could not be played. The text reply is saved above.</p>}
      {recorder.error && (
        <p className="mt-1.5 flex items-start gap-1 text-xs text-destructive"><AlertCircle className="mt-0.5 h-3 w-3 shrink-0" /> {recorder.error}</p>
      )}
      {error && (
        <p className="mt-1.5 flex items-center gap-2 text-xs text-destructive">
          <AlertCircle className="h-3 w-3 shrink-0" /> {error}
          {clip && <button type="button" className="underline" onClick={onSend}>Retry</button>}
        </p>
      )}
      {!recorder.supported && <p className="mt-1.5 text-xs text-muted-foreground">Voice recording is not supported in this browser.</p>}
      <p className={cn("mt-1.5 text-[10px] leading-snug text-muted-foreground", compact && "text-[10px]")}>
        Voice is read-only advice: spoken replies can discuss the portfolio but cannot propose or make changes. Use text to request strategy updates or alert resolutions, which appear as approval cards. Max {MAX_SECONDS}s per recording; the reply audio is only kept for the current response.
      </p>
    </div>
  );
}
