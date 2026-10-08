import { Link } from "wouter";
import VoiceSettingsPanel from "@/components/nexus/NexusVoiceSettings";
import NexusChatRetention from "@/components/nexus/NexusChatRetention";

export default function NexusVoiceSettings() {
  return <div className="mx-auto min-w-0 max-w-2xl space-y-6 p-3 sm:p-6">
    <div>
      <h1 className="text-2xl font-bold">NEXUS Voice</h1>
      <p className="mt-1 text-sm text-muted-foreground">Saved on this device for your account. Local voices run on this server without speech API charges. ElevenLabs is optional and asks for confirmation before every generation. These controls apply to NEXUS voice replies, not the separate OpenClaw interface.</p>
    </div>
    <VoiceSettingsPanel />
    <NexusChatRetention />
    <Link href="/nexus/console" className="text-sm text-primary">Open NEXUS console</Link>
    <Link href="/settings/nexus-google" className="ml-4 text-sm text-primary">Manage my Gmail and Calendar connection</Link>
  </div>;
}
