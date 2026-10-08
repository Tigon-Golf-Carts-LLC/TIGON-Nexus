import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import "./nexus-console.css";

export type OrbState = "idle" | "loading" | "listening" | "recording" | "thinking" | "speaking" | "paused" | "error";

const LABELS: Record<OrbState, string> = {
  idle: "Standby",
  loading: "Loading voice",
  listening: "Listening",
  recording: "Hearing you",
  thinking: "Thinking",
  speaking: "Speaking",
  paused: "Speech paused",
  error: "Voice error",
};

/** Subscribes to real voice + chat state events. Chat busy overrides idle. */
export function useNexusLiveState(): { state: OrbState; level: number } {
  const [voice, setVoice] = useState<{ state: OrbState; level: number }>({ state: "idle", level: 0 });
  const [chatBusy, setChatBusy] = useState(false);
  useEffect(() => {
    const onVoice = (e: Event) => {
      const d = (e as CustomEvent).detail as { state?: OrbState; level?: number } | undefined;
      if (d?.state) setVoice({ state: d.state, level: Math.max(0, Math.min(1, Number(d.level) || 0)) });
    };
    const onChat = (e: Event) => {
      const d = (e as CustomEvent).detail as { busy?: boolean } | undefined;
      setChatBusy(!!d?.busy);
    };
    window.addEventListener("nexus:voice-state", onVoice);
    window.addEventListener("nexus:chat-state", onChat);
    return () => {
      window.removeEventListener("nexus:voice-state", onVoice);
      window.removeEventListener("nexus:chat-state", onChat);
    };
  }, []);
  if (voice.state === "idle" && chatBusy) return { state: "thinking", level: 0 };
  return voice;
}

export default function NexusOrb({ size = 220, showLabel = true, className }: { size?: number; showLabel?: boolean; className?: string }) {
  const { state, level } = useNexusLiveState();
  const active = state === "recording" || state === "speaking" || state === "listening";
  const scale = 0.62 + (active ? level * 0.28 : 0);
  return (
    <div className={cn("flex flex-col items-center", className)} data-testid="status-nexus-orb" data-state={state}>
      <div className="nx-orb" data-state={state} style={{ width: size }} aria-hidden>
        <div className="nx-haze" style={{ width: "100%", height: "100%", transform: `scale(${0.9 + level * 0.3})`, opacity: active ? 0.6 + level * 0.4 : undefined }} />
        <div className="nx-tick" />
        <div className="nx-ring nx-ring-dash" style={{ width: "92%", height: "92%" }} />
        <div className="nx-ring nx-ring-arc" style={{ width: "80%", height: "80%" }} />
        <div className="nx-ring nx-ring-arc2" style={{ width: "72%", height: "72%" }} />
        <div className="nx-ring" style={{ width: "58%", height: "58%", opacity: 0.4 }} />
        <div className="nx-core" style={{ width: "60%", height: "60%", transform: `scale(${scale / 0.62})` }} />
        <span className="nx-display relative text-[11px] font-bold tracking-[0.4em] text-[hsl(200_60%_8%)]" style={{ fontSize: Math.max(9, size / 18) }}>NEXUS</span>
      </div>
      {showLabel && (
        <p className="nx-label mt-3" data-testid="text-nexus-state" aria-live="polite">{LABELS[state]}</p>
      )}
    </div>
  );
}
