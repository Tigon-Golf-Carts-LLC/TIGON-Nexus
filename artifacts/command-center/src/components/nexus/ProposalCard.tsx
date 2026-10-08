import { Check, X, Clock, AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PROPOSAL_LABELS, type NexusProposal } from "@/lib/nexus";

function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="italic text-muted-foreground">empty</span>;
  if (typeof v === "string") return <p className="whitespace-pre-wrap break-words">{v || <span className="italic text-muted-foreground">empty</span>}</p>;
  if (typeof v === "object" && !Array.isArray(v)) {
    return (
      <dl className="space-y-1.5">
        {Object.entries(v as Record<string, unknown>).map(([k, val]) => (
          <div key={k}>
            <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{k}</dt>
            <dd className="whitespace-pre-wrap break-words">{typeof val === "string" ? val : JSON.stringify(val)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <pre className="whitespace-pre-wrap break-words font-mono text-xs">{JSON.stringify(v, null, 2)}</pre>;
}

const STATUS = {
  pending: { label: "Awaiting approval", icon: Clock, cls: "text-amber-500 border-amber-500/40 bg-amber-500/10" },
  approved: { label: "Approved and applied", icon: Check, cls: "text-emerald-500 border-emerald-500/40 bg-emerald-500/10" },
  rejected: { label: "Rejected", icon: X, cls: "text-muted-foreground border-border bg-muted/40" },
  stale: { label: "Stale: data changed since proposal", icon: AlertTriangle, cls: "text-destructive border-destructive/40 bg-destructive/10" },
  executing: { label: "Outcome pending — do not retry", icon: Clock, cls: "text-amber-500 border-amber-500/40" },
  uncertain: { label: "Outcome uncertain — check Google; do not retry", icon: AlertTriangle, cls: "text-amber-500 border-amber-500/40" },
  failed: { label: "Failed — not retried", icon: AlertTriangle, cls: "text-destructive border-destructive/40" },
} as const;

export default function ProposalCard({
  proposal,
  canApprove,
  busy,
  onDecide,
  compact,
}: {
  proposal: NexusProposal;
  canApprove: boolean;
  busy: boolean;
  onDecide: (d: "approve" | "reject") => void;
  compact?: boolean;
}) {
  const s = STATUS[proposal.status] ?? STATUS.pending;
  const [confirmGoogle, setConfirmGoogle] = useState(false);
  useEffect(() => { setConfirmGoogle(false); }, [proposal.id]);
  const Icon = s.icon;
  return (
    <div className="mt-3 overflow-hidden rounded-md border border-primary/30 bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-primary/5 px-3 py-2">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">Proposed change</p>
          <p className="text-sm font-semibold">{PROPOSAL_LABELS[proposal.kind] ?? proposal.kind}</p>
        </div>
        <span className={cn("inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium", s.cls)}>
          <Icon className="h-3 w-3" /> {s.label}
        </span>
      </div>
      <p className="px-3 pt-2 text-sm text-muted-foreground">{proposal.description}</p>
      <div className={cn("grid gap-2 p-3 text-sm", compact ? "grid-cols-1" : "sm:grid-cols-2")}>
        <div className="rounded border border-border bg-muted/30 p-2.5">
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Before</p>
          <Value v={proposal.before} />
        </div>
        <div className="rounded border border-primary/40 bg-primary/5 p-2.5">
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-primary">After</p>
          <Value v={proposal.after} />
        </div>
      </div>
      {proposal.status === "pending" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
          {proposal.kind === "google_change" && confirmGoogle && <p className="w-full text-sm" role="status">Send or change Google records exactly as shown above? This external action cannot be undone here.</p>}
          <Button size="sm" disabled={!canApprove || busy} onClick={() => {
            if (proposal.kind === "google_change" && !confirmGoogle) { setConfirmGoogle(true); return; }
            onDecide("approve"); setConfirmGoogle(false);
          }}>
            <Check className="mr-1 h-3.5 w-3.5" /> {confirmGoogle ? "Confirm Google change" : "Approve"}
          </Button>
          {confirmGoogle && <Button size="sm" variant="outline" onClick={() => setConfirmGoogle(false)}>Back</Button>}
          <Button size="sm" variant="outline" disabled={!canApprove || busy} onClick={() => onDecide("reject")}>
            <X className="mr-1 h-3.5 w-3.5" /> Reject
          </Button>
          {!canApprove && <span className="text-xs text-muted-foreground">Your role can view but not approve changes.</span>}
        </div>
      )}
    </div>
  );
}
