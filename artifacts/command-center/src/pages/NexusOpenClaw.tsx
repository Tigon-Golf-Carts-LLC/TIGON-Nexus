import { useState } from "react";
import { Link } from "wouter";
import Nexus from "./Nexus";
import { useQuery } from "@tanstack/react-query";
import { nexusFetch } from "@/lib/nexus";
import VoiceSettingsPanel from "@/components/nexus/NexusVoiceSettings";

export default function NexusOpenClaw() {
  const [mode, setMode] = useState<"nexus" | "openclaw">("openclaw");
  const service = useQuery({ queryKey: ["nexus", "openclaw-status"], queryFn: () => nexusFetch<{ ready: boolean; adminRequired: boolean; setupRequired?: boolean }>(`/openclaw-status?origin=${encodeURIComponent(window.location.origin)}`), enabled: mode === "openclaw", refetchInterval: mode === "openclaw" ? 10000 : false });
  return <div className="min-h-dvh bg-background">
    <header className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-4 py-3">
      <Link href="/dashboard" className="rounded border border-primary/40 px-3 py-2 text-sm text-primary">← Back to full dashboard</Link>
      <nav className="flex w-full flex-wrap gap-2 sm:w-auto [&>*]:min-h-10" aria-label="NEXUS engines">
        <Link href="/nexus/console" className="rounded border border-border px-3 py-2 text-sm">NEXUS console</Link>
        <button className="rounded border border-border px-3 py-2 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={mode === "nexus"} onClick={() => setMode("nexus")}>Voice &amp; portfolio assistant</button>
      </nav>
    </header>
    <details className="border-b border-border px-4 py-2" data-testid="nexus-voice-settings-panel">
      <summary className="cursor-pointer text-sm font-medium">Voice settings</summary>
      <div className="mx-auto max-w-2xl py-3"><VoiceSettingsPanel /></div>
    </details>
    {mode === "nexus" ? <main className="p-4"><Nexus /></main> : service.data?.ready ? <main><p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">NEXUS · OpenClaw. Local AI with no per-message API fee; replies can take a few minutes on this server. Use your profile menu for appearance options. Server controls and executable tools remain restricted. Voice &amp; portfolio assistant provides local voice and approved business changes.</p><iframe title="NEXUS OpenClaw control interface" src={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/nexus/openclaw/`} className="h-[calc(100dvh-112px)] w-full border-0" /></main> : <main className="mx-auto max-w-3xl p-8">
      <h1 className="text-2xl font-bold">NEXUS · OpenClaw</h1>
      <p className="mt-4 text-muted-foreground">{service.data?.adminRequired ? "The OpenClaw control interface is restricted to TIGON administrators. Your NEXUS assistant remains available in the other tab." : service.isError ? "OpenClaw status could not be reached. Your NEXUS assistant remains available." : service.data?.setupRequired ? "The OpenClaw runtime is not installed on this server. Your NEXUS assistant remains available in the other tab." : "Checking or starting OpenClaw. This page checks automatically. Your NEXUS assistant remains available in the other tab."}</p>
    </main>}
  </div>;
}
