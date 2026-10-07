import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_SECONDS = 30;
export const MAX_BYTES = 4 * 1024 * 1024;
const TARGET_RATE = 24000;

function downsample(buf: Float32Array, from: number, to: number): Float32Array {
  if (to >= from) return buf;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(buf.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(buf.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += buf[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE");
  w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export type RecorderState = "idle" | "requesting" | "recording" | "ready";

/** Microphone recorder producing base64 PCM WAV. Explicit start/stop; never auto-sends. */
export function useVoiceRecorder() {
  const supported =
    typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia &&
    typeof window !== "undefined" && !!(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext);
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState<{ base64: string; bytes: number; seconds: number } | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<ScriptProcessorNode | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedRef = useRef(0);

  const teardown = useCallback(() => {
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    if (nodeRef.current) { nodeRef.current.onaudioprocess = null; nodeRef.current.disconnect(); nodeRef.current = null; }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current) { void ctxRef.current.close().catch(() => undefined); ctxRef.current = null; }
  }, []);

  const finalize = useCallback(() => {
    const rate = ctxRef.current?.sampleRate ?? 48000;
    const dur = (performance.now() - startedRef.current) / 1000;
    teardown();
    const total = chunksRef.current.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of chunksRef.current) { merged.set(c, off); off += c.length; }
    chunksRef.current = [];
    const limited = merged.subarray(0, Math.min(merged.length, rate * MAX_SECONDS));
    const wav = encodeWav(downsample(limited, rate, TARGET_RATE), Math.min(rate, TARGET_RATE));
    if (total === 0) { setError("No audio was captured. Try again."); setState("idle"); return; }
    if (wav.length > MAX_BYTES) { setError("Recording is too large (over 4 MB). Record a shorter message."); setState("idle"); return; }
    setClip({ base64: toBase64(wav), bytes: wav.length, seconds: Math.min(MAX_SECONDS, Math.round(dur)) });
    setState("ready");
  }, [teardown]);

  const finalizeRef = useRef(finalize);
  finalizeRef.current = finalize;

  const start = useCallback(async () => {
    if (!supported) { setError("Voice recording is not supported in this browser."); return; }
    setError(null); setClip(null); setSeconds(0); chunksRef.current = [];
    setState("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      streamRef.current = stream;
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      ctxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => { chunksRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
      src.connect(node);
      node.connect(ctx.destination);
      nodeRef.current = node;
      startedRef.current = performance.now();
      setState("recording");
      timerRef.current = window.setInterval(() => {
        const s = (performance.now() - startedRef.current) / 1000;
        setSeconds(Math.floor(s));
        if (s >= MAX_SECONDS) finalizeRef.current();
      }, 250);
    } catch (e) {
      teardown();
      setState("idle");
      const name = e instanceof DOMException ? e.name : "";
      setError(
        name === "NotAllowedError" || name === "SecurityError" ? "Microphone permission was denied. Allow mic access in your browser settings."
          : name === "NotFoundError" ? "No microphone was found."
          : "Could not start the microphone.",
      );
    }
  }, [supported, teardown]);

  const stop = useCallback(() => { if (state === "recording") finalize(); }, [state, finalize]);

  const cancel = useCallback(() => {
    teardown(); chunksRef.current = []; setClip(null); setSeconds(0); setState("idle");
  }, [teardown]);

  useEffect(() => () => teardown(), [teardown]);

  return { supported, state, seconds, error, clip, start, stop, cancel, clearError: () => setError(null) };
}

export type PlaybackState = "idle" | "playing" | "blocked" | "error";

/** Plays returned base64 WAV via native Audio. Handles autoplay blocking. */
export function useReplyAudio() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const [state, setState] = useState<PlaybackState>("idle");
  const [hasAudio, setHasAudio] = useState(false);

  const release = useCallback(() => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.onended = null; audioRef.current.src = ""; audioRef.current = null; }
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
  }, []);

  const play = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    a.currentTime = 0;
    a.play().then(() => setState("playing")).catch((e: unknown) => {
      setState(e instanceof DOMException && e.name === "NotAllowedError" ? "blocked" : "error");
    });
  }, []);

  const load = useCallback((base64: string) => {
    release();
    try {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      urlRef.current = url;
      const a = new Audio(url);
      a.onended = () => setState("idle");
      audioRef.current = a;
      setHasAudio(true);
      play();
    } catch {
      setState("error");
    }
  }, [release, play]);

  const stop = useCallback(() => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
    setState("idle");
  }, []);

  const clear = useCallback(() => { release(); setHasAudio(false); setState("idle"); }, [release]);

  useEffect(() => () => release(), [release]);

  return { state, hasAudio, load, play, stop, clear };
}
