import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetToolkitBrand, useSaveToolkitBrand, useResetToolkitBrand, getGetToolkitBrandQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/geo";

export function ToolkitBrand({ isAdmin }: { isAdmin: boolean }) {
  const query = useGetToolkitBrand();
  const save = useSaveToolkitBrand();
  const reset = useResetToolkitBrand();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const busy = save.isPending || reset.isPending;
  const refresh = () => qc.invalidateQueries({ queryKey: getGetToolkitBrandQueryKey() });
  return <section className="space-y-3 rounded-md border bg-card p-4">
    <h2 className="font-semibold">Toolkit agency branding</h2>
    <p className="text-xs text-muted-foreground">Saved branding appears in bundled utilities’ downloadable HTML reports and the llms generator’s agency-attribution section. The white-label loader also exports the merged config. Omitted fields keep upstream defaults; site identity, original source and example files stay unchanged.</p>
    {query.isLoading ? <p>Loading branding…</p> : query.isError ?
      <div role="alert">{errorMessage(query.error)} <Button variant="outline" onClick={() => query.refetch()}>Retry</Button></div> :
      query.data && <>
        <p className="break-all text-xs">Active: {query.data.source === "agency" ? "Saved agency configuration" : "Bundled example"} · SHA-256 {query.data.revision}</p>
        {isAdmin && <>
          <label htmlFor="toolkit-brand-json" className="block text-sm">Brand overrides (JSON)</label>
          <Textarea id="toolkit-brand-json" className="min-h-48 font-mono text-xs" disabled={busy}
            value={draft ?? (query.data.source === "agency" ? query.data.configJson : '{\n  "name": "Your Agency"\n}')}
            onChange={(e) => { setDraft(e.target.value); setMessage(""); }} />
          <p className="text-xs text-muted-foreground">Allowed keys: name, cover_tag, website, phone, contact_name, colors. Colors: primary, primary_bright, secondary, bg_deep, bg_dark, bg_card, border, text_primary, text_secondary, text_accent. Use #RRGGBB values. No comments or extra keys.</p>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => {
              setMessage("");
              save.mutate({ data: { configJson: draft ?? (query.data.source === "agency" ? query.data.configJson : '{"name":"Your Agency"}') } }, {
                onSuccess: async (data) => { qc.setQueryData(getGetToolkitBrandQueryKey(), data); setDraft(null); setMessage("Saved. Future bundled toolkit runs will use this configuration."); await refresh(); },
                onError: (e) => setMessage(errorMessage(e)),
              });
            }}>{save.isPending ? "Saving…" : "Save agency branding"}</Button>
            <Button variant="outline" disabled={busy || query.data.source !== "agency"} onClick={() => {
              if (!window.confirm("Remove saved agency branding? Future runs will use the bundled example. Past runs will not change.")) return;
              setMessage("");
              reset.mutate(undefined, { onSuccess: async () => { setDraft(null); setMessage("Restored bundled example for future runs."); await refresh(); }, onError: (e) => setMessage(errorMessage(e)) });
            }}>Use bundled example</Button>
          </div>
        </>}
      </>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
