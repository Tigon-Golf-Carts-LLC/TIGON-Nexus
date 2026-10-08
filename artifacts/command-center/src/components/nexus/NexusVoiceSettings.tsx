import { useEffect, useRef, useState } from "react";
import { useVoicePrefs, type VoiceProvider } from "@/lib/voicePrefs";
import { speechBlobUrl, speechProblem, synthesize, useNexusVoices, usePaidConfirm } from "@/lib/nexusSpeech";
import PaidVoiceConfirm from "@/components/nexus/PaidVoiceConfirm";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import NexusSpeechUsage from "./NexusSpeechUsage";
import { nexusFetch } from "@/lib/nexus";
import { createDeviceSpeech, useDeviceVoices, type DeviceSpeech } from "@/lib/deviceSpeech";
import { useMutation } from "@tanstack/react-query";

const SAMPLE = "Hello. I am Nexus. This is a sample of my selected voice.";
const sel = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";

export default function NexusVoiceSettings() {
  const [prefs, setPrefs] = useVoicePrefs();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const voices = useNexusVoices();
  const retry = useMutation({
    mutationFn: () => nexusFetch("/voices/retry", { method: "POST" }),
    onSettled: () => { void voices.refetch(); },
  });
  const confirm = usePaidConfirm();
  const [status, setStatus] = useState<"idle" | "confirming" | "loading" | "playing" | "paused" | "blocked" | "error">("idle");
  const deviceVoiceList = useDeviceVoices();
  const device = useRef<DeviceSpeech | null>(null);
  const [hasClip, setHasClip] = useState(false);
  const [message, setMessage] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const player = useRef<HTMLDivElement | null>(null);
  const generation = useRef(0);
  const url = useRef<string | undefined>(undefined);
  const cancelRef = useRef(confirm.cancel);
  cancelRef.current = confirm.cancel;
  const release = () => {
    generation.current++;
    cancelRef.current();
    device.current?.stop(); device.current = null;
    const a = audio.current;
    if (a) { a.onplay = a.onpause = a.onerror = a.onended = null; a.pause(); a.removeAttribute("src"); }
    audio.current = null;
    setHasClip(false);
    player.current?.replaceChildren();
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = undefined;
  };
  useEffect(() => {
    const hidden = () => { if (document.hidden) { release(); setStatus("idle"); } };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); release(); };
  }, []);
  useEffect(() => { if (audio.current) audio.current.volume = prefs.volume; }, [prefs.volume]);
  useEffect(() => { const a = audio.current as (HTMLAudioElement & { preservesPitch?: boolean }) | null; if (a) { a.playbackRate = prefs.speed; a.preservesPitch = true; } }, [prefs.speed]);
  useEffect(() => {
    release(); setStatus("idle"); setMessage("");
  }, [prefs.provider, prefs.localVoiceId, prefs.elevenLabsVoiceId, prefs.elevenLabsModelId, prefs.browserVoiceURI, prefs.spoken]);

  const cat = voices.data;
  const problem = speechProblem(prefs, cat);

  const test = async () => {
    release(); setMessage("");
    const token = generation.current;
    const p = prefs;
    const issue = speechProblem(p, cat);
    if (issue) { setStatus("error"); setMessage(issue); return; }
    if (p.provider === "browser") { startDevice(token, p); return; }
    let paidOk = false;
    if (p.provider === "elevenlabs") {
      setStatus("confirming");
      paidOk = await confirm.request(SAMPLE);
      if (token !== generation.current) return;
      if (!paidOk) { setStatus("idle"); return; }
    }
    setStatus("loading");
    try {
      const res = await synthesize(SAMPLE, p, paidOk);
      if (token !== generation.current) return;
      url.current = speechBlobUrl(res);
      const a = new Audio(url.current) as HTMLAudioElement & { preservesPitch?: boolean }; a.volume = prefsRef.current.volume; audio.current = a;
      a.playbackRate = prefsRef.current.speed; a.preservesPitch = true; setHasClip(true);
      a.controls = true; a.className = "w-full";
      a.setAttribute("aria-label", "NEXUS voice sample");
      player.current?.replaceChildren(a);
      a.onplay = () => { if (token === generation.current) setStatus("playing"); };
      a.onpause = () => { if (token === generation.current && !a.ended) setStatus("paused"); };
      a.onerror = () => { if (token === generation.current) { setStatus("error"); setMessage("The browser could not decode the voice sample."); } };
      a.onended = () => { if (token === generation.current) setStatus("idle"); };
      await a.play();
      if (token !== generation.current) { a.pause(); return; }
      setStatus("playing");
    } catch (e) {
      if (token !== generation.current) return;
      const name = e instanceof DOMException ? e.name : "";
      setStatus(name === "NotAllowedError" ? "blocked" : "error");
      setMessage(name === "NotAllowedError" ? "Tap Play voice to allow sound in your browser." : `${p.provider === "elevenlabs" ? "ElevenLabs" : "Local voice"} error: ${e instanceof Error ? e.message : "unavailable"}`);
    }
  };

  function startDevice(token: number, p: typeof prefs) {
    const ok = () => token === generation.current;
    try {
      const d = createDeviceSpeech(SAMPLE, p, {
        onStart: () => { if (ok()) setStatus("playing"); },
        onEnd: () => { if (ok()) setStatus("idle"); },
        onError: m => { if (ok()) { device.current = null; setStatus("error"); setMessage(m); } },
        onPause: () => { if (ok()) setStatus("paused"); },
        onResume: () => { if (ok()) setStatus("playing"); },
      });
      device.current = d; setStatus("loading"); d.start();
    } catch (e) { setStatus("error"); setMessage(e instanceof Error ? e.message : "Device speech unavailable."); }
  }
  const pause = () => {
    if (prefs.provider === "browser") { device.current?.pause(); setStatus("paused"); }
    else audio.current?.pause();
  };
  const resume = () => {
    if (prefs.provider === "browser") { device.current?.resume(); setStatus("playing"); }
    else void audio.current?.play().catch(() => setMessage("Sound is blocked. Check this site's audio permissions."));
  };
  const replay = () => {
    setMessage("");
    if (prefs.provider === "browser") {
      device.current?.stop(); device.current = null;
      generation.current++; startDevice(generation.current, prefsRef.current); return;
    }
    const a = audio.current; if (!a) return; // retained clip only; never re-synthesizes
    a.currentTime = 0; a.playbackRate = prefsRef.current.speed;
    void a.play().catch(() => setMessage("Sound is blocked. Check this site's audio permissions."));
  };
  const canReplay = prefs.provider === "browser" ? (status !== "loading" && status !== "confirming" && !!prefs.browserVoiceURI && deviceVoiceList.length > 0 && (status === "playing" || status === "paused" || status === "idle" && !!device.current) ) : hasClip;

  const setProvider = (v: VoiceProvider) => { release(); setStatus("idle"); setMessage(""); setPrefs({ ...prefs, provider: v }); };

  return <section className="space-y-5 rounded-md border border-border bg-card p-5" aria-label="Voice settings">
    <NexusSpeechUsage />
    <div className="flex items-center justify-between gap-4">
      <div>
        <Label htmlFor="spoken">Spoken replies</Label>
        <p className="text-xs text-muted-foreground">When off, NEXUS shows replies as text only.</p>
      </div>
      <Switch id="spoken" checked={prefs.spoken} onCheckedChange={v => setPrefs({ ...prefs, spoken: v })} data-testid="switch-spoken-replies" />
    </div>

    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Voice provider</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup">
        {([["browser", "On-device voices"], ["local", "Local (no speech API fee)"], ["elevenlabs", "ElevenLabs (paid, asks each time)"]] as const).map(([v, l]) =>
          <button key={v} type="button" role="radio" aria-checked={prefs.provider === v} onClick={() => setProvider(v)} data-testid={`provider-${v}`}
            className="rounded-md border border-border px-3 py-2 text-sm aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-foreground">{l}</button>)}
      </div>
      {voices.isLoading && <div className="h-9 animate-pulse rounded-md bg-muted" />}
      {voices.isError && <p role="alert" className="text-sm text-destructive">Voice catalog failed: {voices.error instanceof Error ? voices.error.message : "unknown error"} <button className="underline" onClick={() => void voices.refetch()}>Retry</button></p>}
      {prefs.provider === "browser" && <div className="space-y-1" data-testid="device-voice-setup">
        <Label htmlFor="device-voice">On-device voice</Label>
        {deviceVoiceList.length === 0
          ? <p role="status" className="text-sm text-muted-foreground" data-testid="no-device-voices">No on-device voices are available in this browser. Install a voice in your device's speech settings, or choose another provider. No cloud voice is used.</p>
          : <select id="device-voice" className={sel} value={prefs.browserVoiceURI ?? ""} onChange={e => setPrefs({ ...prefs, browserVoiceURI: e.target.value || null })} data-testid="select-device-voice">
              <option value="">Choose a voice</option>
              {prefs.browserVoiceURI && !deviceVoiceList.some(v => v.voiceURI === prefs.browserVoiceURI) && <option value={prefs.browserVoiceURI}>Previously selected voice (not available)</option>}
              {deviceVoiceList.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
            </select>}
        <p className="text-xs text-muted-foreground">Speech runs on this device with no server request or fee. Speed and volume changes apply the next time a sample or reply starts.</p>
      </div>}
      {cat && prefs.provider === "local" && <div className="space-y-1">
        <Label htmlFor="local-voice">Local voice</Label>
        <select id="local-voice" className={sel} value={prefs.localVoiceId} onChange={e => setPrefs({ ...prefs, localVoiceId: e.target.value })} data-testid="select-local-voice">
          {!cat.local.some(v => v.id === prefs.localVoiceId) && <option value={prefs.localVoiceId}>{prefs.localVoiceId} (not installed)</option>}
          {cat.local.map(v => <option key={v.id} value={v.id}>{v.name}{v.available ? "" : " (not ready)"}</option>)}
        </select>
        <div className="space-y-2 pt-2" data-testid="local-voice-setup">
          <p role="status" className="text-sm">Local setup: {cat.localSetup.state} · {cat.localSetup.completed}/{cat.localSetup.total} models verified</p>
          <ul className="text-xs text-muted-foreground">
            {cat.localSetup.models.map(model => <li key={model.id}>{model.id === "recognition" ? "Speech recognition" : cat.local.find(v => v.id === model.id)?.name ?? model.id}: {model.state}</li>)}
          </ul>
          {cat.localSetup.error && <p role="alert" className="text-sm text-destructive">{cat.localSetup.error}</p>}
          {cat.localSetup.state !== "ready" && (cat.canRetryLocalSetup
            ? <Button variant="outline" disabled={retry.isPending || cat.localSetup.state === "running"} onClick={() => retry.mutate()} data-testid="retry-local-voice">
                {retry.isPending || cat.localSetup.state === "running" ? "Setup in progress…" : "Retry local setup"}
              </Button>
            : <p className="text-xs text-muted-foreground">Only an administrator can retry local setup.</p>)}
          {retry.isError && <p role="alert" className="text-sm text-destructive">{retry.error.message}</p>}
          <p className="text-xs text-muted-foreground">Retry keeps verified working models. Local setup never switches to a paid provider.</p>
        </div>
      </div>}
      {cat && prefs.provider === "elevenlabs" && <div className="space-y-3">
        {cat.elevenLabsError && <p role="alert" className="text-sm text-destructive">ElevenLabs: {cat.elevenLabsError}</p>}
        <div className="space-y-1">
          <Label htmlFor="el-voice">ElevenLabs voice</Label>
          <select id="el-voice" className={sel} value={prefs.elevenLabsVoiceId ?? ""} onChange={e => setPrefs({ ...prefs, elevenLabsVoiceId: e.target.value || null })} data-testid="select-elevenlabs-voice">
            <option value="">Choose a voice</option>
            {cat.elevenlabs.map(v => <option key={v.id} value={v.id} disabled={!v.available}>{v.name}{v.available ? "" : " (unavailable)"}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="el-model">ElevenLabs model</Label>
          <select id="el-model" className={sel} value={prefs.elevenLabsModelId ?? ""} onChange={e => setPrefs({ ...prefs, elevenLabsModelId: e.target.value || null })} data-testid="select-elevenlabs-model">
            <option value="">Choose a model</option>
            {cat.models.map(v => <option key={v.id} value={v.id} disabled={!v.available}>{v.name}{v.available ? "" : " (unavailable)"}</option>)}
          </select>
        </div>
        <p className="text-xs text-muted-foreground">Text is sent to ElevenLabs and credits may apply. Every generation, including spoken replies and retries, requires your confirmation. There is no automatic fallback between providers.</p>
      </div>}
    </fieldset>

    <div className="space-y-2">
      <div className="flex justify-between"><Label>Playback volume</Label><span className="font-mono text-xs text-muted-foreground">{Math.round(prefs.volume * 100)}%</span></div>
      <Slider value={[Math.round(prefs.volume * 100)]} min={0} max={100} step={1} onValueChange={([v]) => setPrefs({ ...prefs, volume: v / 100 })} data-testid="slider-voice-volume" />
    </div>
    <div className="space-y-2">
      <div className="flex justify-between"><Label htmlFor="voice-speed">Playback speed</Label><span className="font-mono text-xs text-muted-foreground">{prefs.speed.toFixed(1)}x</span></div>
      <Slider id="voice-speed" aria-label="Playback speed" value={[prefs.speed]} min={0.5} max={2} step={0.1} onValueChange={([v]) => setPrefs({ ...prefs, speed: Math.round(v * 10) / 10 })} data-testid="slider-voice-speed" />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={() => void test()} disabled={status === "loading" || status === "confirming"} data-testid="button-test-voice">{status === "loading" ? (prefs.provider === "browser" ? "Starting..." : "Synthesizing...") : "Test voice"}</Button>
      {status === "playing" && <Button variant="outline" onClick={pause} aria-label="Pause voice sample" data-testid="button-pause-voice">Pause</Button>}
      {status === "paused" && <Button variant="outline" onClick={resume} aria-label="Resume voice sample" data-testid="button-resume-voice">Resume</Button>}
      {canReplay && <Button variant="outline" onClick={replay} aria-label="Replay voice sample" data-testid="button-replay-voice">Replay</Button>}
      {status === "blocked" && <Button onClick={() => {
        void audio.current?.play().then(() => { setStatus("playing"); setMessage(""); }).catch(() => setMessage("Sound is blocked. Check this site's audio permissions."));
      }}>Play voice</Button>}
      {(status === "playing" || status === "paused" || status === "loading" || status === "confirming") && <Button variant="outline" onClick={() => { release(); setStatus("idle"); }}>Stop</Button>}
      <span role="status" className="text-xs text-muted-foreground">{status === "playing" ? "Playing" : status === "paused" ? "Paused" : ""}</span>
    </div>
    <PaidVoiceConfirm preview={confirm.pending} onAccept={confirm.accept} onCancel={confirm.cancel} />
    {problem && cat && status !== "error" && <p className="text-sm text-amber-600">{problem}</p>}
    {prefs.volume === 0 && <p role="alert" className="text-sm text-destructive">Voice volume is muted. Increase playback volume to hear NEXUS.</p>}
    <div ref={player} data-testid="nexus-voice-player" />
    <p className="text-xs text-muted-foreground">After Test voice, use Pause, Resume and Replay. Replay reuses the sample already generated (no new request or charge); on-device voices speak it again locally. Changing speed applies immediately to audio samples and on the next playback for on-device voices. If its timer advances but you hear nothing, check your device volume, browser-tab mute, and selected speakers or Bluetooth output.</p>
    {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
  </section>;
}
