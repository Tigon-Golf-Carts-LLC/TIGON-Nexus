import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, AlertTriangle, ExternalLink, Mail, CalendarDays, Unplug, PlugZap } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { googleKeys, useGoogleCalendars, useGoogleCommand, useGoogleState } from "@/lib/nexusGoogle";
import NexusGoogleHistory from "./NexusGoogleHistory";

function readFlag(): "connected" | "error" | null {
  const v = new URLSearchParams(window.location.search).get("google");
  return v === "connected" || v === "error" ? v : null;
}

export default function NexusGoogleSettings() {
  const { data, isLoading, error, refetch, uid } = useGoogleState();
  const qc = useQueryClient();
  const cmd = useGoogleCommand();
  const [flag, setFlag] = useState(readFlag);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [form, setForm] = useState({ emailEnabled: false, calendarEnabled: false, calendarId: "", timeZone: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cals = useGoogleCalendars(!!data?.connected && data.calendarPermission && data.calendarEnabled);

  useEffect(() => {
    if (flag) {
      const url = new URL(window.location.href);
      url.searchParams.delete("google");
      window.history.replaceState(null, "", url.toString());
    }
  }, [flag]);

  useEffect(() => {
    if (data) setForm({ emailEnabled: data.emailEnabled && data.mailPermission, calendarEnabled: data.calendarEnabled && data.calendarPermission, calendarId: data.calendarId, timeZone: data.timeZone });
  }, [uid, data?.emailEnabled, data?.calendarEnabled, data?.calendarId, data?.timeZone, data?.mailPermission, data?.calendarPermission]);

  const connect = () => {
    setMsg(null);
    cmd.mutate({ command: "connect" }, {
      onSuccess: (r) => { if (r.authUrl) window.location.assign(r.authUrl); else setMsg({ ok: false, text: r.message ?? "Google did not return a sign-in link." }); },
      onError: (e) => setMsg({ ok: false, text: e.message }),
    });
  };
  const disconnect = () => {
    cmd.mutate({ command: "disconnect", confirmed: true }, {
      onSuccess: (r) => { setConfirmDisconnect(false); qc.removeQueries({ queryKey: googleKeys.calendars(uid) }); qc.removeQueries({ queryKey: [...googleKeys.all(uid), "search"] }); setMsg({ ok: true, text: r.message ?? "Disconnected." }); },
      onError: (e) => setMsg({ ok: false, text: e.message }),
    });
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    cmd.mutate({ command: "settings", ...form }, {
      onSuccess: (r) => { qc.removeQueries({ queryKey: [...googleKeys.all(uid), "search"] }); setMsg({ ok: true, text: r.message ?? "Preferences saved." }); },
      onError: (e) => setMsg({ ok: false, text: e.message }),
    });
  };

  return <div className="mx-auto min-w-0 max-w-3xl space-y-6 p-3 sm:p-6">
    <header>
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Settings / Personal connection</p>
      <h1 className="mt-1 text-2xl font-bold">My Gmail and Calendar</h1>
      <p className="mt-1 text-sm text-muted-foreground">This connection belongs only to you, the signed-in user. Nobody else on the team can use your Google account through NEXUS, and you never use theirs. Searches return short provider snippets only; nothing is summarized by AI or sent to an external model.</p>
    </header>

    {flag === "connected" && <Banner ok onClose={() => setFlag(null)}>Google account connected. Choose what NEXUS may access below.</Banner>}
    {flag === "error" && <Banner onClose={() => setFlag(null)}>Google sign-in did not complete. Nothing was connected. You can try again.</Banner>}
    {msg && <Banner ok={msg.ok} onClose={() => setMsg(null)}>{msg.text}</Banner>}

    {isLoading ? <div className="space-y-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-48 w-full" /></div>
      : error ? <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load your Google connection: {error.message}
          <button type="button" onClick={() => void refetch()} className="ml-3 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Retry</button>
        </div>
      : data && <>
        <NexusGoogleHistory key={uid} retentionDays={data.retentionDays ?? 0} connected={data.connected} />
        <section aria-labelledby="conn" className="rounded-md border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="conn" className="font-semibold">Connection</h2>
              {!data.configured ? <p className="mt-1 text-sm text-muted-foreground">Setup required: an administrator must configure the Google OAuth client and enable Gmail and Calendar APIs in <Link href="/settings/platform-credentials" className="text-primary underline">Platform Credentials</Link>. Connecting is unavailable until then.</p>
                : data.connected ? <p className="mt-1 flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden /> Connected as <span className="break-all font-mono">{data.accountEmail || "your Google account"}</span></p>
                : <p className="mt-1 text-sm text-muted-foreground">Not connected. You will be sent to Google to grant access, then returned here.</p>}
              {data.connected && <p className="mt-2 text-xs text-muted-foreground">Google granted: Gmail {data.mailPermission ? "yes" : "no"}, Calendar {data.calendarPermission ? "yes" : "no"}.</p>}
            </div>
            {data.configured && (data.connected
              ? <button type="button" onClick={() => setConfirmDisconnect(true)} disabled={cmd.isPending} className="inline-flex items-center gap-2 rounded border border-destructive/50 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive disabled:opacity-50"><Unplug className="h-4 w-4" aria-hidden />Disconnect</button>
              : <button type="button" onClick={connect} disabled={cmd.isPending} className="inline-flex items-center gap-2 rounded bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"><PlugZap className="h-4 w-4" aria-hidden />{cmd.isPending ? "Opening Google..." : "Connect my Google account"}</button>)}
          </div>
          {confirmDisconnect && <div role="alertdialog" aria-labelledby="dc-title" className="mt-4 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm">
            <p id="dc-title" className="font-medium">Disconnect your Google account from NEXUS?</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>Your stored tokens and local draft content are removed. Safety records and unknown-outcome warnings remain.</li>
              <li>Private Google content saved in chat remains until you delete that conversation or it expires under your separate chat retention setting.</li>
              <li>Any pending requests are invalidated and can no longer be approved.</li>
              <li>This does not revoke the consent you gave Google. To fully revoke, remove the app in your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">Google account permissions<ExternalLink className="h-3 w-3" aria-hidden /></a>.</li>
            </ul>
            <div className="mt-3 flex gap-2">
              <button type="button" autoFocus onClick={() => setConfirmDisconnect(false)} className="rounded border border-border px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Cancel</button>
              <button type="button" onClick={disconnect} disabled={cmd.isPending} className="rounded bg-destructive px-3 py-1.5 text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive disabled:opacity-50">{cmd.isPending ? "Disconnecting..." : "Yes, disconnect"}</button>
            </div>
          </div>}
        </section>

        <form onSubmit={save} aria-labelledby="prefs" className="space-y-4 rounded-md border border-border bg-card p-4">
          <h2 id="prefs" className="font-semibold">What NEXUS may use</h2>
          {!data.connected && <p className="text-sm text-muted-foreground">Connect first to change these preferences.</p>}
          <fieldset disabled={!data.connected || cmd.isPending} className="space-y-4 disabled:opacity-60">
            <Toggle id="g-mail" icon={<Mail className="h-4 w-4" aria-hidden />} label="Gmail" hint={data.mailPermission ? "Search mail and prepare drafts for your approval." : "Google did not grant Gmail access."} checked={form.emailEnabled} onChange={(v) => setForm(f => ({ ...f, emailEnabled: v }))} disabled={!data.mailPermission} />
            <Toggle id="g-cal" icon={<CalendarDays className="h-4 w-4" aria-hidden />} label="Google Calendar" hint={data.calendarPermission ? "Search events and prepare event changes for your approval." : "Google did not grant Calendar access."} checked={form.calendarEnabled} onChange={(v) => setForm(f => ({ ...f, calendarEnabled: v }))} disabled={!data.calendarPermission} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Calendar for new and edited events</span>
                {cals.isLoading ? <Skeleton className="h-9 w-full" /> : cals.data?.items?.length
                  ? <select value={form.calendarId} onChange={(e) => { const c = cals.data?.items?.find(i => i.id === e.target.value); setForm(f => ({ ...f, calendarId: e.target.value, timeZone: c?.timeZone || f.timeZone })); }} className="h-9 w-full rounded border border-border bg-background px-2">
                      {!cals.data.items.some(i => i.id === form.calendarId) && <option value={form.calendarId}>{form.calendarId || "Choose a calendar"}</option>}
                      {cals.data.items.map(c => <option key={c.id} value={c.id}>{c.title}{c.editable === false ? " (read-only)" : ""}</option>)}
                    </select>
                  : <input value={form.calendarId} onChange={(e) => setForm(f => ({ ...f, calendarId: e.target.value }))} maxLength={1024} className="h-9 w-full rounded border border-border bg-background px-2" placeholder="primary" />}
                {cals.error && <span className="mt-1 block text-xs text-destructive">Could not list calendars: {cals.error.message}</span>}
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Time zone (IANA)</span>
                <input value={form.timeZone} onChange={(e) => setForm(f => ({ ...f, timeZone: e.target.value }))} maxLength={100} className="h-9 w-full rounded border border-border bg-background px-2 font-mono" placeholder={Intl.DateTimeFormat().resolvedOptions().timeZone} />
              </label>
            </div>
            <button type="submit" className="rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{cmd.isPending ? "Saving..." : "Save preferences"}</button>
          </fieldset>
        </form>

        <section className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
          <p>{data.canApprove ? "Your role can prepare drafts and approve them. Nothing is sent or saved in Google until you approve the exact preview." : "Your role can search your own mail and calendar. Preparing and approving drafts is limited to admins and analysts."}</p>
          <div className="mt-3 flex flex-wrap gap-4">
            <Link href="/nexus/google" className="text-primary underline-offset-2 hover:underline">Open Gmail and Calendar tools</Link>
            <Link href="/settings/nexus" className="text-primary underline-offset-2 hover:underline">NEXUS Voice settings</Link>
          </div>
          <p className="mt-3 text-xs">An original implementation inspired by KAT; no AGPL code is reused.</p>
        </section>
      </>}
  </div>;
}

function Banner({ ok = false, children, onClose }: { ok?: boolean; children: React.ReactNode; onClose: () => void }) {
  return <div role={ok ? "status" : "alert"} className={`flex items-start gap-2 rounded-md border p-3 text-sm ${ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/50 bg-destructive/10 text-destructive"}`}>
    {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
    <span className="flex-1">{children}</span>
    <button type="button" onClick={onClose} className="text-xs underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Dismiss</button>
  </div>;
}

function Toggle({ id, icon, label, hint, checked, onChange, disabled }: { id: string; icon: React.ReactNode; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <div className="flex items-start justify-between gap-3">
    <label htmlFor={id} className="min-w-0">
      <span className="flex items-center gap-2 text-sm font-medium">{icon}{label}</span>
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </label>
    <Switch id={id} checked={checked && !disabled} onCheckedChange={onChange} disabled={disabled} />
  </div>;
}
