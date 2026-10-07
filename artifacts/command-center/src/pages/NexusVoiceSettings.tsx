import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { nexusFetch } from "@/lib/nexus";
import { useVoicePrefs } from "@/lib/voicePrefs";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";

export default function NexusVoiceSettings() {
  const [prefs, setPrefs] = useVoicePrefs();
  const [status, setStatus] = useState<"idle" | "loading" | "playing" | "blocked" | "error">("idle");
  const [message, setMessage] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const generation = useRef(0);
  const url = useRef<string | undefined>(undefined);
  const release = () => {
    generation.current++;
    audio.current?.pause(); audio.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = undefined;
  };
  useEffect(() => release, []);
  useEffect(() => { if (audio.current) audio.current.volume = prefs.volume; }, [prefs.volume]);

  const test = async () => {
    release(); setStatus("loading"); setMessage("");
    const token = generation.current;
    try {
      const wav = await nexusFetch<{ data: string }>("/speech", { method: "POST", body: JSON.stringify({ text: "This is the NEXUS local voice. Playback is working on this device." }) });
      if (token !== generation.current) return;
      const bytes = Uint8Array.from(atob(wav.data), ch => ch.charCodeAt(0));
      url.current = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      const a = new Audio(url.current); a.volume = prefs.volume; audio.current = a;
      a.onended = () => setStatus("idle");
      await a.play();
      setStatus("playing");
    } catch (e) {
      if (token !== generation.current) return;
      const name = e instanceof DOMException ? e.name : "";
      setStatus(name === "NotAllowedError" ? "blocked" : "error");
      setMessage(name === "NotAllowedError" ? "Tap Play voice to allow sound in your browser." : e instanceof Error ? `Local voice unavailable: ${e.message}` : "Local voice unavailable.");
    }
  };

  return <div className="mx-auto max-w-2xl space-y-6 p-6">
    <div>
      <h1 className="text-2xl font-bold">NEXUS Voice</h1>
      <p className="mt-1 text-sm text-muted-foreground">Saved on this device for your account. Replies are synthesized by the local Piper voice on this server; no paid or cloud speech provider is used.</p>
    </div>
    <section className="space-y-5 rounded-md border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="spoken">Spoken replies</Label>
          <p className="text-xs text-muted-foreground">When off, NEXUS shows replies as text only.</p>
        </div>
        <Switch id="spoken" checked={prefs.spoken} onCheckedChange={v => setPrefs({ ...prefs, spoken: v })} data-testid="switch-spoken-replies" />
      </div>
      <div className="space-y-2">
        <div className="flex justify-between"><Label>Playback volume</Label><span className="font-mono text-xs text-muted-foreground">{Math.round(prefs.volume * 100)}%</span></div>
        <Slider value={[Math.round(prefs.volume * 100)]} min={0} max={100} step={1} onValueChange={([v]) => setPrefs({ ...prefs, volume: v / 100 })} data-testid="slider-voice-volume" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void test()} disabled={status === "loading"} data-testid="button-test-voice">{status === "loading" ? "Synthesizing..." : "Test voice"}</Button>
        {status === "blocked" && <Button onClick={() => {
          void audio.current?.play().then(() => { setStatus("playing"); setMessage(""); }).catch(() => setMessage("Sound is blocked. Check this site's audio permissions."));
        }}>Play voice</Button>}
        {status === "playing" && <Button variant="outline" onClick={() => { release(); setStatus("idle"); }}>Stop</Button>}
        <span role="status" className="text-xs text-muted-foreground">{status === "playing" ? "Playing" : ""}</span>
      </div>
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    </section>
    <Link href="/nexus/console" className="text-sm text-primary">Open NEXUS console</Link>
  </div>;
}
