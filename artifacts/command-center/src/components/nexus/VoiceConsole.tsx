import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Model } from "vosk-browser";
import { confirmMissingConversation, MISSING_CHAT_NOTICE, useCreateNexusConversation, useSendNexusMessage } from "@/lib/nexus";
import { Button } from "@/components/ui/button";
import { Link, useLocation } from "wouter";
import { useVoicePrefs } from "@/lib/voicePrefs";
import { speechBlobUrl, speechProblem, synthesize, useNexusVoices, usePaidConfirm } from "@/lib/nexusSpeech";
import PaidVoiceConfirm from "@/components/nexus/PaidVoiceConfirm";
import { prepareRecognitionDownload } from "@/lib/recognitionDownload";
import { voiceModelError } from "@/lib/voiceModelError";
import { createDeviceSpeech, type DeviceSpeech } from "@/lib/deviceSpeech";
import type { NexusSpeechResponse } from "@workspace/api-client-react";

type State = "idle" | "loading" | "listening" | "recording" | "thinking" | "speaking" | "paused" | "error";
export interface VoiceConsoleControls { startListening: () => void }
export default function VoiceConsole({ conversationId, onConversationCreated, onConversationMissing, compact: _compact, controlsRef }: {
  conversationId: string | null; onConversationCreated: (id: string | null) => void; compact?: boolean;
  onConversationMissing?: (id: string) => void;
  controlsRef?: Ref<VoiceConsoleControls>;
}) {
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState("");
  const [permissionHelp, setPermissionHelp] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [replyText, setReplyText] = useState("");
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [replay, setReplay] = useState<{ text: string; clip?: NexusSpeechResponse } | null>(null);
  const device = useRef<DeviceSpeech | null>(null);
  const [location] = useLocation();
  const create = useCreateNexusConversation();
  const send = useSendNexusMessage();
  const current = useRef({ conversationId, onConversationCreated, onConversationMissing, location, create, send });
  current.current = { conversationId, onConversationCreated, onConversationMissing, location, create, send };
  const generation = useRef(0);
  const stateRef = useRef<State>("idle");
  const cleanup = useRef<() => void>(() => {});
  const audio = useRef<HTMLAudioElement | null>(null);
  const replyUrl = useRef<string | undefined>(undefined);
  const sessionId = useRef<string | null>(conversationId);
  const [prefs] = useVoicePrefs();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  useEffect(() => {
    if (audio.current) { audio.current.volume = prefs.volume; audio.current.playbackRate = prefs.speed; }
  }, [prefs.volume, prefs.speed]);
  const voices = useNexusVoices();
  const catalogRef = useRef(voices.data);
  catalogRef.current = voices.data;
  const confirm = usePaidConfirm();
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const outCleanup = useRef<() => void>(() => {});
  /** Real output RMS from reply audio, measured on the supplied AudioContext. */
  const attachOutput = (a: HTMLAudioElement, ctx: AudioContext | undefined, live: () => boolean) => {
    outCleanup.current(); outCleanup.current = () => {};
    // Never divert audible media into a suspended context. Element.play() can
    // resolve successfully even when that context silently blocks its output.
    if (!ctx || ctx.state !== "running") return;
    let src: MediaElementAudioSourceNode | undefined;
    try {
      src = ctx.createMediaElementSource(a);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
      src.connect(analyser); analyser.connect(ctx.destination);
      const buf = new Float32Array(analyser.fftSize);
      let raf = 0;
      const tick = () => {
        if (live() && stateRef.current === "paused") { raf = requestAnimationFrame(tick); return; }
        if (!live() || stateRef.current !== "speaking") return;
        analyser.getFloatTimeDomainData(buf);
        let n = 0; for (let i = 0; i < buf.length; i++) n += buf[i] * buf[i];
        const rms = Math.sqrt(n / buf.length);
        window.dispatchEvent(new CustomEvent("nexus:voice-state", { detail: { state: "speaking", level: Math.min(1, rms * 6) } }));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      outCleanup.current = () => {
        cancelAnimationFrame(raf);
        try { src?.disconnect(); analyser.disconnect(); } catch { /* already disconnected */ }
      };
    } catch {
      // Once an element is bound to Web Audio, reconnect it to an audible
      // destination rather than leaving it attached to a broken analyser.
      if (src) {
        src.disconnect();
        src.connect(ctx.destination);
        outCleanup.current = () => src?.disconnect();
      }
    }
  };
  const change = (s: State, level = 0) => {
    stateRef.current = s; setState(s);
    window.dispatchEvent(new CustomEvent("nexus:voice-state", { detail: { state: s, level } }));
  };
  const stop = () => {
    generation.current++;
    confirmRef.current.cancel();
    cleanup.current(); cleanup.current = () => {};
    outCleanup.current(); outCleanup.current = () => {};
    audio.current?.pause(); audio.current = null;
    device.current?.stop(); device.current = null;
    if (replyUrl.current) URL.revokeObjectURL(replyUrl.current);
    replyUrl.current = undefined;
    setPlaybackBlocked(false);
    change("idle");
  };
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); stop(); };
  }, []);
  useEffect(() => {
    stop();
    if (sessionId.current !== conversationId) setReplay(null);
    sessionId.current = conversationId;
  }, [conversationId, location]);
  useEffect(() => { stop(); setReplay(null); }, [prefs.provider, prefs.localVoiceId, prefs.browserVoiceURI, prefs.elevenLabsVoiceId, prefs.elevenLabsModelId, prefs.spoken]);

  const playDevice = (text: string, live: () => boolean, finish: () => void) => {
    device.current?.stop();
    device.current = createDeviceSpeech(text, prefsRef.current, {
      onStart: () => { if (live()) change("speaking"); },
      onPause: () => { if (live()) change("paused"); },
      onResume: () => { if (live()) change("speaking"); },
      onEnd: () => { if (live()) finish(); },
      onError: message => { if (live()) { setError(message); finish(); } },
    });
    device.current.start();
  };

  const replayReply = async () => {
    if (!replay) return;
    stop(); setError("");
    const token = generation.current;
    const live = () => token === generation.current;
    try {
      change("speaking");
      if (!replay.clip) { playDevice(replay.text, live, stop); return; }
      replyUrl.current = speechBlobUrl(replay.clip);
      const a = new Audio(replyUrl.current); audio.current = a;
      a.volume = prefsRef.current.volume; a.playbackRate = prefsRef.current.speed;
      a.onended = () => { if (live()) stop(); };
      a.onerror = () => { if (live()) { stop(); setError("The saved reply audio could not be played."); } };
      await a.play();
    } catch (e) {
      if (live()) { stop(); setError(e instanceof Error ? e.message : "Reply playback failed."); }
    }
  };

  const pauseReply = () => {
    if (device.current) device.current.pause();
    else if (audio.current) { audio.current.pause(); change("paused"); }
  };
  const resumeReply = async () => {
    if (device.current) { device.current.resume(); return; }
    if (!audio.current) return;
    const token = generation.current;
    try { await audio.current.play(); if (token === generation.current) change("speaking"); }
    catch { if (token === generation.current) setError("Playback could not resume. Tap Replay reply."); }
  };

  const start = async (wake: boolean) => {
    stop(); setReplay(null); setError(""); setPermissionHelp(false); setTranscript(""); setReplyText("");
    const token = generation.current;
    let model: Model | undefined;
    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const live = () => token === generation.current;
    cleanup.current = () => {
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach(t => t.stop());
      if (ctx) void ctx.close().catch(() => {});
      ctx = undefined;
      model?.terminate();
    };
    change("loading");
    try {
      if (!window.isSecureContext) {
        throw new DOMException("Microphone access requires HTTPS. Open the secure app address in a new tab.", "SecurityError");
      }
      const doc = document as Document & {
        permissionsPolicy?: { allowsFeature: (feature: string) => boolean };
        featurePolicy?: { allowsFeature: (feature: string) => boolean };
      };
      const policy = doc.permissionsPolicy ?? doc.featurePolicy;
      if (policy?.allowsFeature("microphone") === false) {
        throw new DOMException("This embedded page is not allowed to use the microphone. Open NEXUS in a new tab, then allow microphone access.", "SecurityError");
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("This browser does not provide microphone access. Open NEXUS in an up-to-date browser over HTTPS.");
      }
      // Unlock audio within the original tap, before microphone/model awaits.
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new Ctor();
      await ctx.resume();
      if (!live()) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (!live()) { stream.getTracks().forEach(t => t.stop()); return; }
      const url = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/nexus/speech-model`;
      const check = await fetch(url, { method: "HEAD", credentials: "include", signal: AbortSignal.timeout(10000) });
      if (!check.ok) throw new Error(`Local speech model unavailable (${check.status}). Try again shortly.`);
      await prepareRecognitionDownload();
      if (!live()) return;
      model = new Model(url, -1);
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Speech model loading timed out. Stop and retry on a faster connection.")), 120000);
        model!.on("load", m => { clearTimeout(timeout); "result" in m && m.result ? resolve() : reject(new Error("Local speech model could not load.")); });
        model!.on("error", message => {
          clearTimeout(timeout);
          reject(new Error(voiceModelError(message)));
        });
      });
      if (!live()) { model.terminate(); return; }
      const recognizer = new model.KaldiRecognizer(ctx.sampleRate);
      let heard = "", lastSpeech = Date.now(), captureStarted = Date.now(), triggered = !wake, processing = false;
      const reset = () => {
        heard = ""; triggered = !wake; captureStarted = lastSpeech = Date.now();
        change(wake ? "listening" : "recording");
      };
      const perform = async (text: string) => {
        if (!text.trim() || processing || !live()) return;
        processing = true; setTranscript(text); change("thinking");
        try {
          const c = current.current;
          let id = sessionId.current;
          if (!id) {
            id = (await c.create.mutateAsync("Voice conversation")).id;
            // Parent selection is deferred until session stops to avoid resetting live capture.
            sessionId.current = id;
          }
          if (!live()) return;
          const result = await c.send.mutateAsync({ id, content: text, provider: "local", confirmPaid: false, pagePath: c.location }).catch(async e => {
            if (await confirmMissingConversation(id!, e) && live()) {
              // Stop before notifying the parent: never resume the wake loop or replay a turn.
              stop();
              setError(MISSING_CHAT_NOTICE);
              setReplay(null);
              setReplyText("");
              sessionId.current = null;
              c.onConversationMissing?.(id!);
              c.onConversationCreated(null);
            }
            throw e;
          });
          if (!live()) return;
          const answer = result.messages.at(-1)?.content ?? "";
          setReplyText(answer);
          const finish = () => {
            if (!live()) return;
            processing = false;
            if (wake) reset();
            else { stop(); c.onConversationCreated(id!); }
          };
          if (!prefsRef.current.spoken || !answer.trim()) { finish(); return; }
          const p = prefsRef.current;
          const issue = speechProblem(p, catalogRef.current);
          if (issue) { setError(`Spoken reply skipped: ${issue} The text reply is shown above.`); finish(); return; }
          if (p.provider === "browser") {
            setReplay({ text: answer });
            playDevice(answer, live, finish);
            return;
          }
          let paidOk = false;
          if (p.provider === "elevenlabs") {
            paidOk = await confirmRef.current.request(answer);
            if (!live()) return;
            if (!paidOk) { setError("ElevenLabs generation declined. The text reply is shown above."); finish(); return; }
          }
          const wav = await synthesize(answer, p, paidOk);
          if (!live()) return;
          setReplay({ text: answer, clip: wav });
          if (replyUrl.current) URL.revokeObjectURL(replyUrl.current);
          replyUrl.current = speechBlobUrl(wav);
          const a = new Audio(replyUrl.current); audio.current = a;
          a.volume = prefsRef.current.volume;
          a.playbackRate = prefsRef.current.speed;
          a.onended = () => { outCleanup.current(); outCleanup.current = () => {}; finish(); };
          a.onerror = () => {
            if (!live()) return;
            setError("The reply audio could not be decoded. The text reply is shown above.");
            a.onended?.(new Event("ended"));
          };
          change("speaking");
          attachOutput(a, ctx, live);
          try { await a.play(); }
          catch {
            outCleanup.current(); outCleanup.current = () => {};
            // The element was bound to the mic AudioContext, which closes below; use a fresh element for retry.
            a.onended = null; a.onerror = null; a.pause();
            const retry = new Audio(replyUrl.current); audio.current = retry;
            retry.playbackRate = prefsRef.current.speed;
            // Mobile browsers may require a fresh gesture after asynchronous inference.
            cleanup.current(); cleanup.current = () => {};
            retry.onended = () => { if (live()) { stop(); c.onConversationCreated(id!); } };
            change("idle"); setPlaybackBlocked(true);
            setError("Your browser requires a tap to play the reply. Listening is paused. Tap Play reply.");
          }
        } catch (e) {
          if (!live()) return;
          stop(); change("error");
          setError(e instanceof Error ? e.message : "Voice failed. No cloud fallback was used.");
          if (sessionId.current) current.current.onConversationCreated(sessionId.current);
        }
      };
      const handleText = (text: string, final: boolean) => {
        if (!live() || processing || !text.trim()) return;
        if (!triggered) {
          const match = /\bnexus\b/i.exec(text);
          if (!match) return;
          triggered = true; captureStarted = Date.now();
          text = text.slice(match.index + match[0].length).trim();
          change("recording");
        } else text = text.replace(/^nexus\b[\s,.]*/i, "");
        if (text) { heard = text; lastSpeech = Date.now(); setTranscript(text); }
        if (final && heard) void perform(heard);
      };
      recognizer.on("result", m => { if ("result" in m && "text" in m.result) handleText(m.result.text, true); });
      recognizer.on("partialresult", m => { if ("result" in m && "partial" in m.result) handleText(m.result.partial, false); });
      const node = ctx.createScriptProcessor(4096, 1, 1);
      let frames = 0;
      node.onaudioprocess = e => {
        if (!live() || processing) return;
        recognizer.acceptWaveform(e.inputBuffer);
        if (++frames % 4 === 0) {
          const samples = e.inputBuffer.getChannelData(0);
          const rms = Math.sqrt(samples.reduce((n, x) => n + x*x, 0) / samples.length);
          if (rms > 0.015) lastSpeech = Date.now();
          window.dispatchEvent(new CustomEvent("nexus:voice-state", { detail: { state: stateRef.current, level: Math.min(1, rms * 8) } }));
        }
      };
      ctx.createMediaStreamSource(stream).connect(node); node.connect(ctx.destination);
      timer = setInterval(() => {
        if (!live() || !triggered || processing) return;
        if (heard && (Date.now() - lastSpeech > 1800 || Date.now() - captureStarted > 30000)) void perform(heard);
        else if (!heard && Date.now() - captureStarted > 8000) {
          if (wake) reset(); else { stop(); setError("No speech detected. Try again."); }
        }
      }, 250);
      reset();
    } catch (e) {
      if (!live()) return;
      stop(); change("error");
      const name = e instanceof Error ? e.name : "";
      const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
      setPermissionHelp(denied || name === "SecurityError");
      setError(denied
        ? "Microphone access was denied. In your browser's site settings, allow Microphone for this site. Also check that your device allows this browser to use the microphone, then try again."
        : name === "NotFoundError"
          ? "No microphone was found. Connect or enable a microphone and try again."
          : name === "NotReadableError"
            ? "The microphone could not be opened. Check device permissions and close any other app using it, then try again."
            : e instanceof Error ? e.message : "Microphone or local model unavailable.");
    }
  };
  useImperativeHandle(controlsRef, () => ({
    startListening: () => {
      if (stateRef.current === "idle" || stateRef.current === "error") void start(false);
    },
  }));
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {playbackBlocked && <Button size="sm" onClick={() => {
        const a = audio.current;
        if (!a) { setPlaybackBlocked(false); return; }
        const token = generation.current;
        const live = () => token === generation.current;
        a.volume = prefsRef.current.volume;
        a.currentTime = 0;
        void a.play().then(() => {
          if (!live()) return;
          setPlaybackBlocked(false); setError(""); change("speaking");
          attachOutput(a, undefined, live);
        }).catch(() => setError("Audio playback is still blocked. Check this site's sound permission, unmute the device, then tap Play reply again. No cloud voice is used."));
      }}>Play reply</Button>}
      {state === "idle" || state === "error" ? <>
        <Button size="sm" onClick={() => void start(true)}>Listen for “Nexus”</Button>
        <Button size="sm" variant="outline" onClick={() => void start(false)}>Speak now</Button>
      </> : <Button size="sm" variant="destructive" onClick={() => { const id = sessionId.current; stop(); if (id) onConversationCreated(id); }}>Stop voice</Button>}
      {state === "speaking" && <Button size="sm" variant="outline" onClick={pauseReply}>Pause reply</Button>}
      {state === "paused" && <Button size="sm" variant="outline" onClick={() => void resumeReply()}>Resume reply</Button>}
      {replay && (state === "idle" || state === "error") && <Button size="sm" variant="outline" onClick={() => void replayReply()}>Replay reply</Button>}
      <span className="self-center text-xs uppercase tracking-widest" role="status">{state}</span>
    </div>
    <p className="text-xs text-muted-foreground">English · First use downloads a ~40 MB recognition model. Speech recognition stays on this device; only your request text is sent to this server after activation. Local voice uses no AI API credits. Leaving this screen or hiding the tab stops listening.</p>
    <p className="text-[11px] text-muted-foreground/70">On-server text model (not OpenClaw). Spoken replies {prefs.spoken ? `on · ${prefs.provider === "elevenlabs" ? "ElevenLabs (confirm each)" : prefs.provider === "browser" ? "On-device voice" : prefs.localVoiceId} · ${Math.round(prefs.volume * 100)}% · ${prefs.speed}×` : "off"} · <Link href="/settings/nexus" className="underline">voice settings</Link></p>
    {replay && <p className="text-[11px] text-muted-foreground">Replay uses this session’s reply only; it does not generate or bill for new audio.</p>}
    <PaidVoiceConfirm preview={confirm.pending} onAccept={confirm.accept} onCancel={confirm.cancel} />
    {transcript && <p className="text-sm"><strong>You:</strong> {transcript}</p>}
    {replyText && <p className="text-sm"><strong>NEXUS:</strong> {replyText}</p>}
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {permissionHelp && <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">NEXUS cannot override browser or device permissions. An embedded preview may also block microphone access. Listening starts only after you tap again.</p>
      <a href={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/nexus/console`} target="_blank" rel="noopener noreferrer" className="inline-block rounded-md border border-primary/40 px-3 py-2 text-primary">
        Open NEXUS in a new tab
      </a>
      <p className="text-xs text-muted-foreground">You can still hear the voice sample without a microphone in <Link href="/settings/nexus" className="underline">NEXUS Voice Settings</Link>.</p>
    </div>}
  </div>;
}
