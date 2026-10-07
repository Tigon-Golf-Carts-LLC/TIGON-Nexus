import { Button } from "@/components/ui/button";

export default function PaidVoiceConfirm({ preview, onAccept, onCancel }: { preview: string | null; onAccept: () => void; onCancel: () => void }) {
  if (preview === null) return null;
  return <div role="alertdialog" aria-label="Confirm ElevenLabs generation" className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm" data-testid="elevenlabs-confirm">
    <p className="font-medium">Send this text to ElevenLabs?</p>
    <p className="text-xs text-muted-foreground">This one generation sends the text below to ElevenLabs and may use your ElevenLabs credits. You will be asked again for every generation, including retries.</p>
    <p className="max-h-20 overflow-auto rounded bg-background/60 p-2 text-xs">{preview.slice(0, 1600)}</p>
    <div className="flex gap-2">
      <Button size="sm" onClick={onAccept} data-testid="button-confirm-elevenlabs">Generate with ElevenLabs</Button>
      <Button size="sm" variant="outline" onClick={onCancel} data-testid="button-cancel-elevenlabs">Cancel</Button>
    </div>
  </div>;
}
