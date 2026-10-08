import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { nexusFetch } from "@/lib/nexus";
import { queryClient } from "@/lib/queryClient";
import type { VoicePrefs } from "@/lib/voicePrefs";
import { deviceSpeechProblem } from "./deviceSpeech";

import type { NexusVoiceCatalog, NexusSpeechRequest, NexusSpeechResponse } from "@workspace/api-client-react";
export type { NexusVoiceCatalog, NexusVoiceOption } from "@workspace/api-client-react";
type SpeechResult = NexusSpeechResponse;

export function useNexusVoices() {
  return useQuery({ queryKey: ["nexus", "voices"], queryFn: () => nexusFetch<NexusVoiceCatalog>("/voices"), staleTime: 0,
    refetchInterval: query => query.state.data?.localSetup.state === "running" ? 2000 : 15000 });
}

/** Validates the saved selection; returns an error message instead of guessing a fallback voice. */
export function speechProblem(prefs: VoicePrefs, catalog: NexusVoiceCatalog | undefined): string | null {
  if (prefs.provider === "browser") return deviceSpeechProblem(prefs);
  if (!catalog) return "Voice catalog is not loaded yet.";
  if (prefs.provider === "local") {
    const v = catalog.local.find(x => x.id === prefs.localVoiceId);
    if (!v) return `Local voice "${prefs.localVoiceId}" is not installed on this server.`;
    if (!v.available) return catalog.localSetup.error ?? `Local voice model "${v.name}" is not ready on this server yet.`;
    return null;
  }
  if (catalog.elevenLabsError) return `ElevenLabs error: ${catalog.elevenLabsError}`;
  if (!prefs.elevenLabsVoiceId) return "Choose an ElevenLabs voice first.";
  if (!prefs.elevenLabsModelId) return "Choose an ElevenLabs model first.";
  const v = catalog.elevenlabs.find(x => x.id === prefs.elevenLabsVoiceId);
  if (!v || !v.available) return "The selected ElevenLabs voice is not available on the connected account.";
  const m = catalog.models.find(x => x.id === prefs.elevenLabsModelId);
  if (!m || !m.available) return "The selected ElevenLabs model is not available on the connected account.";
  return null;
}

export function synthesize(text: string, prefs: VoicePrefs, confirmPaid: boolean) {
  if (prefs.provider === "browser") throw new Error("Device voices must play on this device, not through the server.");
  const paid = prefs.provider === "elevenlabs";
  const body: NexusSpeechRequest = {
    text: text.slice(0, 1600),
    provider: prefs.provider,
    voiceId: paid ? prefs.elevenLabsVoiceId ?? undefined : prefs.localVoiceId,
    ...(paid ? { modelId: prefs.elevenLabsModelId ?? undefined } : {}),
    confirmPaid: paid && confirmPaid,
  };
  return nexusFetch<SpeechResult>("/speech", {
    method: "POST",
    body: JSON.stringify(body),
  }).finally(() => {
    if (paid) void queryClient.invalidateQueries({ queryKey: ["nexus", "speech-usage"] });
  });
}

export function speechBlobUrl(r: SpeechResult) {
  const bytes = Uint8Array.from(atob(r.data), ch => ch.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: r.format === "mp3" ? "audio/mpeg" : "audio/wav" }));
}

/** Per-generation explicit confirmation. cancel() resolves any pending request with false (no leaks). */
export function usePaidConfirm() {
  const [pending, setPending] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const settle = useCallback((ok: boolean) => {
    const r = resolver.current; resolver.current = null; setPending(null); r?.(ok);
  }, []);
  const request = useCallback((preview: string) => {
    resolver.current?.(false);
    setPending(preview);
    return new Promise<boolean>(res => { resolver.current = res; });
  }, []);
  const cancel = useCallback(() => settle(false), [settle]);
  useEffect(() => () => { resolver.current?.(false); resolver.current = null; }, []);
  return { pending, request, cancel, accept: () => settle(true) };
}
