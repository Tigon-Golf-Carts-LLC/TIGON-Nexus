type Source = { url: string; title?: string; snippet?: string; kind?: string };
type Check = { platform?: string; query?: string; checkedAt?: string; status?: string; reason?: string; sources?: Source[]; siteCited?: boolean | null };
type Evidence = { external?: { brand?: string; estimatedCostUsd?: number; knownCostUsd?: number; costComplete?: boolean; checks?: Check[]; limitations?: string[] } };

function safeUrl(url: string) {
  try { const u = new URL(url); return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password; } catch { return false; }
}

export function ExternalEvidence({ evidence }: { evidence: unknown }) {
  const external = (evidence as Evidence | null)?.external;
  if (!external) return <p className="border-t px-4 py-3 text-xs text-muted-foreground">No external search evidence was recorded for this run.</p>;
  return <section className="space-y-3 border-t border-border px-4 py-4">
    <h3 className="text-sm font-semibold">External brand & citation evidence</h3>
    <p className="text-xs text-muted-foreground">
      Brand searched: {external.brand} · Search estimate: ${(external.estimatedCostUsd ?? 0).toFixed(4)} ·
      Recorded provider cost: ${(external.knownCostUsd ?? 0).toFixed(4)}
      {!external.costComplete && " + unknown charges (one or more calls did not return billing data)"}. AI report charges are separate.
    </p>
    {(external.checks ?? []).map((check, i) => <details key={i} className="rounded border border-border p-3" open={check.status === "observed"}>
      <summary className="cursor-pointer text-sm font-medium">{check.platform} — {check.status === "no_results" ? "No results in sample" : check.status}
        {typeof check.siteCited === "boolean" && (check.siteCited ? " · Site cited in this sample" : " · Site not cited in returned references")}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">{check.query} · {check.checkedAt}</p>
      {check.reason && <p className="mt-1 text-xs">{check.reason}</p>}
      <ul className="mt-2 space-y-2">{(check.sources ?? []).filter((s) => safeUrl(s.url)).map((source) => <li key={source.url} className="text-xs">
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="break-all text-primary underline">{source.title || source.url}</a>
        <span className="ml-2 text-muted-foreground">{source.kind === "ai_citation" ? "AI citation" : "Search evidence"}</span>
        {source.snippet && <p className="mt-1 text-muted-foreground">{source.snippet}</p>}
      </li>)}</ul>
    </details>)}
    <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">{external.limitations?.map((text) => <li key={text}>{text}</li>)}</ul>
  </section>;
}
