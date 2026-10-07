import { useEffect, useState } from "react";
import { useUser } from "@clerk/react";

export interface VoicePrefs { spoken: boolean; volume: number }
export const DEFAULT_VOICE_PREFS: VoicePrefs = { spoken: true, volume: 0.9 };
const EVT = "nexus:voice-prefs";
const key = (uid?: string | null) => `nexus_voice_prefs:${uid || "anon"}`;

export function readVoicePrefs(uid?: string | null): VoicePrefs {
  try {
    const raw = localStorage.getItem(key(uid));
    if (!raw) return DEFAULT_VOICE_PREFS;
    const p = JSON.parse(raw) as Partial<VoicePrefs>;
    return {
      spoken: typeof p.spoken === "boolean" ? p.spoken : true,
      volume: typeof p.volume === "number" && isFinite(p.volume) ? Math.max(0, Math.min(1, p.volume)) : DEFAULT_VOICE_PREFS.volume,
    };
  } catch { return DEFAULT_VOICE_PREFS; }
}

export function writeVoicePrefs(uid: string | null | undefined, prefs: VoicePrefs) {
  try { localStorage.setItem(key(uid), JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(EVT, { detail: { uid: uid || null, prefs } }));
}

/** Per-device, per-Clerk-user voice preferences. */
export function useVoicePrefs(): [VoicePrefs, (p: VoicePrefs) => void] {
  const { user } = useUser();
  const uid = user?.id ?? null;
  const [prefs, setPrefs] = useState<VoicePrefs>(() => readVoicePrefs(uid));
  useEffect(() => {
    setPrefs(readVoicePrefs(uid));
    const on = () => setPrefs(readVoicePrefs(uid));
    window.addEventListener(EVT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener("storage", on); };
  }, [uid]);
  return [prefs, (p) => writeVoicePrefs(uid, p)];
}
