import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/react";
import { Link } from "wouter";
import { AlertTriangle, CalendarDays, ExternalLink, Mail, RefreshCw, Search, Settings2 } from "lucide-react";
import type { GetNexusGoogleParams, NexusGoogleItem, NexusGoogleProposal } from "@workspace/api-client-react";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtDate, STATUS_LABEL, STATUS_TONE, useGoogleCommand, useGoogleState } from "@/lib/nexusGoogle";

const field = "h-9 w-full rounded border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const btn = "inline-flex items-center justify-center gap-2 rounded px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50";
const RFC = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

function browserOffset(d = new Date()) {
  const m = -d.getTimezoneOffset();
  const s = m >= 0 ? "+" : "-";
  const a = Math.abs(m);
  return `${s}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}
function splitRfc(v?: string): { local: string; offset: string } | null {
  const m = v ? RFC.exec(v) : null;
  return m ? { local: m[1], offset: m[2] === "Z" ? "+00:00" : m[2] } : null;
}
const toRfc = (local: string, offset: string) => (local ? `${local}:00${offset}` : "");
function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function NexusGoogleTools() {
  const { userId } = useAuth();
  return <PrivateGoogleTools key={userId ?? "signed-out"} />;
}

function PrivateGoogleTools() {
  const { data, isLoading, error, refetch, isFetching, uid } = useGoogleState();
  const [mailItems, setMailItems] = useState<NexusGoogleItem[] | null>(null);
  const [eventItems, setEventItems] = useState<NexusGoogleItem[] | null>(null);
  const [editEvent, setEditEvent] = useState<NexusGoogleItem | null>(null);
  const prefsKey = data ? [uid, data.accountEmail, data.connected, data.emailEnabled, data.calendarEnabled, data.calendarId, data.timeZone].join("|") : uid;

  useEffect(() => { setMailItems(null); setEventItems(null); setEditEvent(null); }, [prefsKey]);

  if (isLoading) return <Shell><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></Shell>;
  if (error || !data) return <Shell><div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">Could not load your Google connection: {error?.message ?? "Unknown error"} <button type="button" onClick={() => void refetch()} className="ml-2 underline">Retry</button></div></Shell>;

  const mailOn = data.connected && data.mailPermission && data.emailEnabled;
  const calOn = data.connected && data.calendarPermission && data.calendarEnabled;

  return <Shell>
    <section aria-label="Connection status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card p-4 text-sm">
      <div className="min-w-0">
        {!data.configured ? <p><strong>Setup required.</strong> An administrator has not configured Google sign-in for this app.</p>
          : !data.connected ? <p><strong>Not connected.</strong> Connect your own Google account in Settings to use these tools.</p>
          : <p>Using <span className="break-all font-mono">{data.accountEmail}</span> · Calendar <span className="font-mono">{data.calendarId || "not set"}</span> · <span className="font-mono">{data.timeZone || "no time zone"}</span></p>}
        <p className="mt-1 text-xs text-muted-foreground">Gmail {mailOn ? "on" : "off"} · Calendar {calOn ? "on" : "off"} · {data.canApprove ? "You can prepare and approve drafts" : "Search only for your role"}</p>
      </div>
      <Link href="/settings/nexus-google" className={`${btn} border border-border`}><Settings2 className="h-4 w-4" aria-hidden />Connection &amp; history settings</Link>
    </section>

    <div key={`search-${prefsKey}`} className="grid min-w-0 gap-6 lg:grid-cols-2">
      <MailSearch enabled={mailOn} items={mailItems} setItems={setMailItems} />
      <EventSearch enabled={calOn} items={eventItems} setItems={setEventItems} onEdit={data.canApprove ? (i) => { setEditEvent(i); document.getElementById("draft-event")?.scrollIntoView({ behavior: "smooth" }); } : undefined} />
    </div>

    {data.canApprove ? <div key={`drafts-${prefsKey}`} className="grid min-w-0 gap-6 lg:grid-cols-2">
      <DraftMail enabled={mailOn && data.mailSendPermission} account={data.accountEmail} />
      <DraftEvent key={editEvent?.id ?? "new"} enabled={calOn} edit={editEvent} onClearEdit={() => setEditEvent(null)} calendarId={data.calendarId} defaultTz={data.timeZone} />
    </div> : <p className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">Preparing and approving email or event drafts is limited to admin and analyst roles.</p>}

    <GoogleHistory />
    <p className="text-xs text-muted-foreground">Private to you. Original implementation inspired by KAT; no AGPL code reused.</p>
  </Shell>;
}

function GoogleHistory() {
  const [status, setStatus] = useState<NonNullable<GetNexusGoogleParams["status"]>>("all");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const { data, error, isFetching, refetch } = useGoogleState({ status, cursor: cursors.at(-1) });
  return <section aria-labelledby="hist" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="hist" className="font-semibold">Your requests</h2>
        <button type="button" onClick={() => void refetch()} disabled={isFetching} className={`${btn} border border-border`}><RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} aria-hidden />Reload</button>
      </div>
      <label className="block text-sm">Request status
        <select className={`${field} mt-1 max-w-sm`} value={status} onChange={e => {
          setStatus(e.target.value as typeof status); setCursors([undefined]);
        }}>
          <option value="all">All statuses</option>
          <option value="unresolved">Unresolved outcomes (uncertain or executing)</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">Content cleanup leaves safety records here, including unresolved outcomes. These requests cannot be retried.</p>
      {error ? <p role="alert" className="text-sm text-destructive">Could not load requests. Use Reload to try again.</p>
        : !data ? <p role="status" className="text-sm">Loading requests…</p>
        : data.proposals.length === 0 ? <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No requests on this page{status !== "all" ? " matching this status" : ""}. Change the filter or return to the newest requests.</div>
        : data.proposals.map(p => <ProposalCard key={p.id} p={p} account={data.accountEmail} canApprove={data.canApprove} />)}
      <nav aria-label="Request history pages" className="flex flex-wrap items-center gap-2">
        <button className={`${btn} border border-border`} disabled={cursors.length === 1 || isFetching} onClick={() => setCursors([undefined])}>Newest</button>
        <button className={`${btn} border border-border`} disabled={cursors.length === 1 || isFetching} onClick={() => setCursors(c => c.slice(0, -1))}>Newer</button>
        <span className="text-sm" aria-live="polite">Page {cursors.length}</span>
        <button className={`${btn} border border-border`} disabled={!!error || !data?.nextCursor || isFetching} onClick={() => { if (data?.nextCursor) setCursors(c => [...c, data.nextCursor]); }}>Older</button>
      </nav>
    </section>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto min-w-0 max-w-6xl space-y-6 p-3 sm:p-6">
    <header>
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">NEXUS / Personal Google</p>
      <h1 className="mt-1 text-2xl font-bold">My Gmail and Calendar</h1>
      <p className="mt-1 text-sm text-muted-foreground">Searches show up to 20 results with Google's own partial snippets, not AI summaries. Drafts are stored encrypted on this server and change nothing in Google until you approve the exact preview.</p>
    </header>
    {children}
  </div>;
}

function Disabled({ children }: { children: React.ReactNode }) {
  return <p className="rounded border border-dashed border-border p-3 text-xs text-muted-foreground">{children}</p>;
}
function Err({ e }: { e: Error | null }) {
  return e ? <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{e.message}</p> : null;
}
function Results({ items, kind, onEdit }: { items: NexusGoogleItem[] | null; kind: "mail" | "event"; onEdit?: (i: NexusGoogleItem) => void }) {
  if (!items) return null;
  if (!items.length) return <p className="text-sm text-muted-foreground">No matches.</p>;
  return <ul className="divide-y divide-border rounded border border-border" aria-live="polite">
    {items.map(i => <li key={i.id} className="space-y-1 p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words font-medium">{i.title || "(no subject)"}</p>
        {i.sourceUrl && <a href={i.sourceUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 text-primary" aria-label={`Open ${i.title || "item"} in Google`}><ExternalLink className="h-4 w-4" aria-hidden /></a>}
      </div>
      {kind === "mail" ? <p className="break-all text-xs text-muted-foreground">{i.owner}</p>
        : <p className="text-xs text-muted-foreground">{fmtDate(i.start, i.timeZone)} to {fmtDate(i.end, i.timeZone)}{i.timeZone ? ` · ${i.timeZone}` : ""}</p>}
      {i.text && <p className="line-clamp-3 break-words text-xs text-muted-foreground">{i.text}</p>}
      {kind === "event" && onEdit && (i.editable
        ? <button type="button" onClick={() => onEdit(i)} className="text-xs text-primary underline-offset-2 hover:underline">Prepare an edit</button>
        : <p className="text-xs text-muted-foreground">Not editable from here.</p>)}
    </li>)}
  </ul>;
}

function MailSearch({ enabled, items, setItems }: { enabled: boolean; items: NexusGoogleItem[] | null; setItems: (v: NexusGoogleItem[] | null) => void }) {
  const [q, setQ] = useState("");
  const m = useGoogleCommand({ refresh: false });
  return <section aria-labelledby="ms" className="min-w-0 space-y-3 rounded-md border border-border bg-card p-4">
    <h2 id="ms" className="flex items-center gap-2 font-semibold"><Mail className="h-4 w-4" aria-hidden />Search mail</h2>
    {!enabled && <Disabled>Connect Google and enable Gmail in Settings to search.</Disabled>}
    <form onSubmit={(e) => { e.preventDefault(); m.mutate({ command: "searchMail", q }, { onSuccess: (r) => setItems(r.items ?? []) }); }} className="flex gap-2">
      <label htmlFor="mq" className="sr-only">Gmail search query</label>
      <input id="mq" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} required disabled={!enabled} placeholder="from:dealer@example.com newer_than:7d" className={field} />
      <button type="submit" disabled={!enabled || !q.trim() || m.isPending} className={`${btn} bg-primary text-primary-foreground`}><Search className="h-4 w-4" aria-hidden /><span className="sr-only sm:not-sr-only">{m.isPending ? "Searching" : "Search"}</span></button>
    </form>
    <Err e={m.error} />
    {m.isPending ? <Skeleton className="h-24 w-full" /> : <Results items={items} kind="mail" />}
  </section>;
}

function EventSearch({ enabled, items, setItems, onEdit }: { enabled: boolean; items: NexusGoogleItem[] | null; setItems: (v: NexusGoogleItem[] | null) => void; onEdit?: (i: NexusGoogleItem) => void }) {
  const now = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(localInput(now));
  const [to, setTo] = useState(localInput(new Date(now.getTime() + 7 * 864e5)));
  const [q, setQ] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const m = useGoogleCommand({ refresh: false });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocal(null);
    const a = new Date(from), b = new Date(to);
    if (isNaN(a.getTime()) || isNaN(b.getTime()) || b <= a) return setLocal("End must be after start.");
    if (b.getTime() - a.getTime() > 31 * 864e5) return setLocal("The window can be at most 31 days.");
    m.mutate({ command: "searchEvents", timeMin: toRfc(from, browserOffset(a)), timeMax: toRfc(to, browserOffset(b)), ...(q.trim() ? { q } : {}) }, { onSuccess: (r) => setItems(r.items ?? []) });
  };
  return <section aria-labelledby="es" className="min-w-0 space-y-3 rounded-md border border-border bg-card p-4">
    <h2 id="es" className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4" aria-hidden />Search events</h2>
    {!enabled && <Disabled>Connect Google and enable Calendar in Settings to search.</Disabled>}
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs">From<input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} required disabled={!enabled} className={field} /></label>
      <label className="text-xs">To (max 31 days)<input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} required disabled={!enabled} className={field} /></label>
      <label className="text-xs sm:col-span-2">Text (optional)<input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} disabled={!enabled} className={field} /></label>
      <button type="submit" disabled={!enabled || m.isPending} className={`${btn} bg-primary text-primary-foreground sm:col-span-2`}><Search className="h-4 w-4" aria-hidden />{m.isPending ? "Searching..." : "Search events"}</button>
    </form>
    {local && <p role="alert" className="text-sm text-destructive">{local}</p>}
    <Err e={m.error} />
    {m.isPending ? <Skeleton className="h-24 w-full" /> : <Results items={items} kind="event" onEdit={enabled ? onEdit : undefined} />}
  </section>;
}

function DraftMail({ enabled, account }: { enabled: boolean; account: string }) {
  const [f, setF] = useState({ to: "", subject: "", body: "" });
  const [done, setDone] = useState(false);
  const m = useGoogleCommand();
  const valid = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(f.to.trim()) && f.subject.trim() && f.body.trim();
  return <section aria-labelledby="dm" className="min-w-0 space-y-3 rounded-md border border-border bg-card p-4">
    <h2 id="dm" className="font-semibold">Prepare an email</h2>
    <p className="text-xs text-muted-foreground">Creates a local, encrypted request only. No Gmail draft is created and nothing is sent until you approve it below. Sends from {account || "your account"}.</p>
    {!enabled && <Disabled>Requires a connection with Gmail enabled.</Disabled>}
    <form onSubmit={(e) => { e.preventDefault(); setDone(false); m.mutate({ command: "draftMail", to: f.to.trim(), subject: f.subject, body: f.body }, { onSuccess: () => { setDone(true); setF({ to: "", subject: "", body: "" }); } }); }}>
      <fieldset disabled={!enabled || m.isPending} className="space-y-2">
        <label className="block text-xs">To (one address)<input type="email" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} maxLength={254} required className={field} /></label>
        <label className="block text-xs">Subject<input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={200} required className={field} /></label>
        <label className="block text-xs">Body<textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={10000} required rows={6} className={`${field} h-auto py-2`} /></label>
        <button type="submit" disabled={!valid} className={`${btn} bg-primary text-primary-foreground`}>{m.isPending ? "Preparing..." : "Prepare for review"}</button>
      </fieldset>
    </form>
    <Err e={m.error} />
    {done && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">Request saved. Review it under Your requests.</p>}
  </section>;
}

function DraftEvent({ enabled, edit, onClearEdit, calendarId, defaultTz }: { enabled: boolean; edit: NexusGoogleItem | null; onClearEdit: () => void; calendarId: string; defaultTz: string }) {
  const s = splitRfc(edit?.start), e2 = splitRfc(edit?.end);
  const [f, setF] = useState({
    title: edit?.title ?? "", description: edit?.text ?? "", location: edit?.location ?? "",
    start: s?.local ?? "", end: e2?.local ?? "", offset: s?.offset ?? browserOffset(), endOffset: e2?.offset ?? browserOffset(),
    timeZone: edit?.timeZone || defaultTz || Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const [done, setDone] = useState(false);
  const m = useGoogleCommand();
  const allDay = !!edit && (!s || !e2);
  const offsetOk = /^[+-]\d\d:\d\d$/.test(f.offset) && /^[+-]\d\d:\d\d$/.test(f.endOffset);
  const valid = f.title.trim() && f.start && f.end && offsetOk && f.timeZone.trim() && new Date(toRfc(f.end, f.endOffset)) > new Date(toRfc(f.start, f.offset));
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault(); setDone(false);
    m.mutate({ command: "draftEvent", title: f.title, description: f.description, location: f.location, start: toRfc(f.start, f.offset), end: toRfc(f.end, f.endOffset), timeZone: f.timeZone.trim(), ...(edit ? { eventId: edit.id } : {}) }, { onSuccess: () => { setDone(true); if (edit) onClearEdit(); } });
  };
  return <section id="draft-event" aria-labelledby="de" className="min-w-0 space-y-3 rounded-md border border-border bg-card p-4">
    <div className="flex items-center justify-between gap-2">
      <h2 id="de" className="font-semibold">{edit ? "Prepare an event edit" : "Prepare a new event"}</h2>
      {edit && <button type="button" onClick={onClearEdit} className="text-xs text-primary underline">New event instead</button>}
    </div>
    <p className="text-xs text-muted-foreground">Saves to calendar <span className="font-mono">{calendarId || "not set"}</span> after approval. New events have no attendees. Editing an existing event notifies its current attendees. Events cannot be deleted here.</p>
    {allDay && <Disabled>This looks like an all-day event, which cannot be edited here.</Disabled>}
    {!enabled && <Disabled>Requires a connection with Calendar enabled.</Disabled>}
    <form onSubmit={submit}>
      <fieldset disabled={!enabled || allDay || m.isPending} className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs sm:col-span-2">Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} required className={field} /></label>
        <label className="text-xs">Start<input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required className={field} /></label>
        <label className="text-xs">End<input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} required className={field} /></label>
        <label className="text-xs">Start UTC offset<input value={f.offset} onChange={(e) => setF({ ...f, offset: e.target.value })} pattern="[+\-]\d\d:\d\d" required aria-invalid={!offsetOk} className={`${field} font-mono`} /></label>
        <label className="text-xs">End UTC offset<input value={f.endOffset} onChange={(e) => setF({ ...f, endOffset: e.target.value })} pattern="[+\-]\d\d:\d\d" required aria-invalid={!offsetOk} className={`${field} font-mono`} /></label>
        <label className="text-xs">Time zone (IANA)<input value={f.timeZone} onChange={(e) => setF({ ...f, timeZone: e.target.value })} maxLength={100} required className={`${field} font-mono`} /></label>
        <label className="text-xs sm:col-span-2">Location<input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={500} className={field} /></label>
        <label className="text-xs sm:col-span-2">Description<textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={5000} rows={4} className={`${field} h-auto py-2`} /></label>
        <p className="text-xs text-muted-foreground sm:col-span-2">Offsets must match the IANA timezone on each date, including daylight saving changes. Sent as <span className="font-mono">{toRfc(f.start, f.offset) || "..."}</span> to <span className="font-mono">{toRfc(f.end, f.endOffset) || "..."}</span></p>
        <button type="submit" disabled={!valid} className={`${btn} bg-primary text-primary-foreground sm:col-span-2`}>{m.isPending ? "Preparing..." : "Prepare for review"}</button>
      </fieldset>
    </form>
    <Err e={m.error} />
    {done && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">Request saved. Review it under Your requests.</p>}
  </section>;
}

function KV({ obj }: { obj: Record<string, unknown> }) {
  const entries = Object.entries(obj ?? {});
  if (!entries.length) return <p className="text-xs text-muted-foreground">Nothing (new item)</p>;
  return <dl className="space-y-1 text-xs">{entries.map(([k, v]) => <div key={k}><dt className="font-mono uppercase tracking-wide text-muted-foreground">{k}</dt><dd className="whitespace-pre-wrap break-words">{v == null || v === "" ? <em className="text-muted-foreground">empty</em> : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)}</dd></div>)}</dl>;
}

function ProposalCard({ p, account, canApprove }: { p: NexusGoogleProposal; account: string; canApprove: boolean }) {
  const [step, setStep] = useState<"idle" | "approve" | "reject">("idle");
  const m = useGoogleCommand();
  const expired = new Date(p.expiresAt).getTime() < Date.now();
  const decide = (decision: "approve" | "reject") => m.mutate({ command: "decide", proposalId: p.id, decision, ...(decision === "approve" ? { confirmed: true } : {}) }, { onSettled: () => setStep("idle") });
  return <article aria-label={`${p.kind} request`} className="space-y-3 rounded-md border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-sm font-medium">{p.kind === "mail" ? <Mail className="h-4 w-4" aria-hidden /> : <CalendarDays className="h-4 w-4" aria-hidden />}{p.kind === "mail" ? "Send email" : "Save calendar event"}</p>
      <span className={`rounded border px-2 py-0.5 text-xs ${STATUS_TONE[p.status]}`}>{STATUS_LABEL[p.status]}</span>
    </div>
    <p className="text-xs text-muted-foreground">Account {account || "unknown"} · Created {fmtDate(p.createdAt)} · {p.status === "pending" ? `Expires ${fmtDate(p.expiresAt)}` : `Expiry ${fmtDate(p.expiresAt)}`}{p.sourceUrl && <> · <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">Open in Google</a></>}</p>
    {(p.status === "executing" || p.status === "uncertain") && <p role="alert" className="flex items-start gap-2 rounded border border-amber-500/50 bg-amber-500/10 p-2 text-xs"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />NEXUS cannot confirm whether this reached Google. Check {p.kind === "mail" ? "your Gmail Sent folder" : "your Google Calendar"} directly. It will not be retried automatically; do not prepare it again unless you have confirmed it is missing.</p>}
    {p.contentDeletedAt ? <p className="rounded border border-border p-3 text-sm text-muted-foreground">Proposal content was permanently deleted on {fmtDate(p.contentDeletedAt)}. This safety record cannot be approved or retried.</p> : <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded border border-border p-3"><p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Before</p><KV obj={p.before} /></div>
      <div className="rounded border border-primary/40 p-3"><p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-primary">After (exact)</p><KV obj={p.after} /></div>
    </div>
    }
    {p.status === "pending" && !p.contentDeletedAt && canApprove && !expired && <div className="space-y-2">
      {step === "idle" && <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setStep("approve")} className={`${btn} bg-primary text-primary-foreground`}>Approve...</button>
        <button type="button" onClick={() => setStep("reject")} className={`${btn} border border-border`}>Reject...</button>
      </div>}
      {step !== "idle" && <div role="alertdialog" aria-label="Confirm decision" className="rounded border border-border bg-background p-3 text-sm">
        <p>{step === "approve" ? `Run exactly the preview above using ${account || "your account"}? This ${p.kind === "mail" ? "sends the email" : "writes to your calendar"} and cannot be undone here.` : "Reject this request? Nothing will be sent or saved."}</p>
        <div className="mt-2 flex gap-2">
          <button type="button" autoFocus onClick={() => setStep("idle")} className={`${btn} border border-border`}>Back</button>
          <button type="button" onClick={() => decide(step)} disabled={m.isPending} className={`${btn} ${step === "approve" ? "bg-primary text-primary-foreground" : "bg-destructive text-destructive-foreground"}`}>{m.isPending ? "Working..." : step === "approve" ? "Confirm approve" : "Confirm reject"}</button>
        </div>
      </div>}
    </div>}
    {p.status === "pending" && expired && <p className="text-xs text-muted-foreground">This request has expired. Reload to refresh its status.</p>}
    <Err e={m.error} />
    {m.data?.message && <p role="status" className="text-sm">{m.data.message}</p>}
  </article>;
}
