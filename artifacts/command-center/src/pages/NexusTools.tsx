import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useGetMe } from "@workspace/api-client-react";
import { useCreateNexusConversation, useSendNexusMessage } from "@/lib/nexus";
import { PROGRAMS, QUICK_TOOLS, type QuickTool } from "@/lib/nexusToolCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import WorkflowComposer from "@/components/nexus/WorkflowComposer";

type Result = { tool: QuickTool; state: "loading" | "done" | "error"; text: string };

export default function NexusTools() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const [q, setQ] = useState("");
  const create = useCreateNexusConversation();
  const send = useSendNexusMessage();
  const convId = useRef<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const busy = result?.state === "loading";

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = PROGRAMS.filter(p => (isAdmin || !p.admin) && (!s || `${p.name} ${p.desc} ${p.category} ${p.href}`.toLowerCase().includes(s)));
    const map = new Map<string, typeof list>();
    for (const p of list) map.set(p.category, [...(map.get(p.category) ?? []), p]);
    return [...map.entries()];
  }, [q, isAdmin]);

  const run = async (tool: QuickTool) => {
    if (busy) return;
    setResult({ tool, state: "loading", text: "" });
    try {
      if (!convId.current) convId.current = (await create.mutateAsync("NEXUS tools")).id;
      const conv = await send.mutateAsync({ id: convId.current, content: `/tool ${tool}`, provider: "local", confirmPaid: false, pagePath: "/nexus/tools" });
      const last = conv.messages.at(-1);
      if (!last || last.role === "user" || !last.content) throw new Error("NEXUS returned no reply for this tool.");
      setResult({ tool, state: "done", text: last.content });
    } catch (e) {
      setResult({ tool, state: "error", text: e instanceof Error ? e.message : "Tool request failed." });
    }
  };

  return <div className="min-h-[100dvh] bg-background">
    <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h1 className="text-lg font-semibold">NEXUS Tools</h1>
        <nav className="flex gap-2" aria-label="Back">
          <Link href="/nexus/console" className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">Back to Console</Link>
          <Link href="/dashboard" className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">Dashboard</Link>
        </nav>
      </div>
    </header>

    <main className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <section aria-labelledby="about" className="rounded-md border border-border bg-card p-4 text-sm">
        <h2 id="about" className="mb-1 font-medium">What this page is</h2>
        <p className="text-muted-foreground">
          A central place to reach programs that already exist in this app. Quick answers run
          live, read-only database lookups. GEO and Skills workflows below run only after explicit approval of scope and paid usage. Directory entries open the program;
          any changes, scans or sends happen there, with that program's own permissions and confirmations. NEXUS is an independent
          implementation, not a full KAT install: no arbitrary shell, and no GPU voices. Gmail and Google Calendar work only through each signed-in user connecting their own account under Settings: bounded searches, and drafts that change nothing until the owner approves the exact preview.
        </p>
      </section>

      <WorkflowComposer role={me?.role} />

      <section aria-labelledby="quick" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="quick" className="text-base font-semibold">Quick answers</h2>
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground" data-testid="badge-no-ai">Live read-only · no AI API calls</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {QUICK_TOOLS.map(t => <button key={t.id} type="button" disabled={busy} onClick={() => void run(t.id)}
            aria-label={`Run read-only lookup: ${t.label}`} data-testid={`tool-${t.id}`}
            className="rounded-md border border-border bg-card p-3 text-left hover:border-primary disabled:opacity-60">
            <div className="text-sm font-medium">{t.label}</div>
            <div className="text-xs text-muted-foreground">{t.desc}</div>
            <div className="mt-2 font-mono text-[11px] text-muted-foreground">Say: "{t.phrase}"</div>
          </button>)}
        </div>
        <div aria-live="polite" role="region" aria-label="Tool result" data-testid="tool-result" className="min-h-[3rem]">
          {result?.state === "loading" && <div className="h-16 animate-pulse rounded-md bg-muted" />}
          {result?.state === "error" && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            {result.text}<Button size="sm" variant="outline" onClick={() => void run(result.tool)}>Retry</Button></div>}
          {result?.state === "done" && <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-card p-3 font-sans text-sm">{result.text}</pre>}
          {result?.state === "done" && <p className="mt-1 text-xs text-muted-foreground">Saved in your NEXUS conversation history. <Link href="/nexus/console" className="underline">Open the console</Link> to use the voice commands.</p>}
        </div>
        <p className="text-xs text-muted-foreground">You can speak these phrases in the console; they run the same backend text commands.</p>
      </section>

      <section aria-labelledby="dir" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="dir" className="text-base font-semibold">Program directory</h2>
          <Input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search programs" aria-label="Search programs" className="sm:max-w-xs" data-testid="input-tool-search" />
        </div>
        <p className="text-xs text-muted-foreground">Navigation only. Opening a program does not run a scan or take any action.</p>
        {groups.length === 0 && <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No programs match "{q}".</p>}
        {groups.map(([cat, items]) => <div key={cat} className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{cat}</h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(p => <li key={p.href}>
              <Link href={p.href} aria-label={`Open ${p.name}`} data-testid={`open-${p.href.slice(1).replace(/\//g, "-")}`}
                className="flex h-full flex-col rounded-md border border-border bg-card p-3 hover:border-primary">
                <span className="text-sm font-medium">Open {p.name}{p.admin && <span className="ml-2 text-[11px] text-muted-foreground">Admin</span>}</span>
                <span className="text-xs text-muted-foreground">{p.desc}</span>
              </Link>
            </li>)}
          </ul>
        </div>)}
      </section>
    </main>
  </div>;
}
