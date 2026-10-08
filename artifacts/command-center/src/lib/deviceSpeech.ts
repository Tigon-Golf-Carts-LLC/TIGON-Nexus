import { useEffect, useState } from "react";
import type { VoicePrefs } from "./voicePrefs";

/** Only voices explicitly reported as installed on the device are eligible. */
export function deviceVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  return window.speechSynthesis.getVoices().filter(voice => voice.localService === true);
}

export function useDeviceVoices() {
  const [voices, setVoices] = useState(deviceVoices);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const update = () => setVoices(deviceVoices());
    window.speechSynthesis.addEventListener("voiceschanged", update);
    update();
    return () => window.speechSynthesis.removeEventListener("voiceschanged", update);
  }, []);
  return voices;
}

export function deviceSpeechProblem(prefs: VoicePrefs): string | null {
  if (!("speechSynthesis" in window)) return "This browser does not support device speech.";
  if (!deviceVoices().length) return "No on-device voices are available. Install a voice in your device’s speech settings, or select Local server voice.";
  if (!deviceVoices().some(voice => voice.voiceURI === prefs.browserVoiceURI)) return "Select an available on-device voice.";
  return null;
}

export interface DeviceSpeech {
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
}

/** No server request, cloud fallback, audio/text persistence, or implicit voice selection. */
export function createDeviceSpeech(
  text: string, prefs: VoicePrefs,
  callbacks: { onStart?: () => void; onEnd: () => void; onError: (message: string) => void; onPause?: () => void; onResume?: () => void },
): DeviceSpeech {
  const problem = deviceSpeechProblem(prefs);
  if (problem) throw new Error(problem);
  const synthesis = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text.slice(0, 1600));
  utterance.voice = deviceVoices().find(voice => voice.voiceURI === prefs.browserVoiceURI)!;
  utterance.lang = utterance.voice.lang;
  utterance.volume = Math.max(0, Math.min(1, prefs.volume));
  utterance.rate = Math.max(0.5, Math.min(2, prefs.speed));
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearTimer = () => { clearTimeout(timer); timer = undefined; };
  utterance.onstart = () => { if (active) { clearTimer(); callbacks.onStart?.(); } };
  utterance.onend = () => { if (active) { clearTimer(); active = false; callbacks.onEnd(); } };
  utterance.onerror = event => {
    if (!active) return;
    clearTimer(); active = false;
    callbacks.onError(`Device speech failed (${event.error}). No cloud voice was used.`);
  };
  utterance.onpause = () => { if (active) callbacks.onPause?.(); };
  utterance.onresume = () => { if (active) callbacks.onResume?.(); };
  return {
    start() {
      active = true;
      // Clear any suspended utterance before starting this explicitly requested one.
      synthesis.cancel(); synthesis.resume();
      timer = setTimeout(() => {
        if (!active) return;
        active = false; synthesis.cancel();
        callbacks.onError("Device voice did not start. Tap Replay or choose a different voice.");
      }, 10000);
      synthesis.speak(utterance);
    },
    pause() { if (active) synthesis.pause(); },
    resume() { if (active) synthesis.resume(); },
    stop() { const wasActive = active; active = false; clearTimer(); if (wasActive) synthesis.cancel(); },
  };
}
