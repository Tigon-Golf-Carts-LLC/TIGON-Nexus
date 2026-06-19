import { useState } from "react";
import {
  useListConnectedApps,
  getListConnectedAppsQueryKey,
  useRevokeConnectedApp,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { Copy, Check, Plug, Trash2, ShieldCheck } from "lucide-react";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

const MCP_URL = `${window.location.origin}/mcp`;

const STEPS = [
  "In Claude, open Settings → Connectors (or Custom Connectors).",
  'Click "Add custom connector".',
  "Paste the MCP server URL below.",
  "Claude opens a TIGON Nexus sign-in / authorization page — approve read-only access.",
  "The connector is now available in your Claude conversations.",
] as const;

export default function ConnectClaude() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);

  const { data: apps = [], isLoading } = useListConnectedApps({
    query: { queryKey: getListConnectedAppsQueryKey() },
  });
  const revoke = useRevokeConnectedApp();

  const { sorted, sortKey, sortDir, toggleSort } = useSortableTable(
    apps,
    {
      app: (a) => a.clientName,
      access: (a) => a.scope ?? "mcp:read",
      connected: (a) => a.createdAt,
      lastUsed: (a) => a.lastUsedAt ?? null,
    },
    { initialKey: "connected", initialDir: "desc" },
  );

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(MCP_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Copy failed", description: "Copy the URL manually.", variant: "destructive" });
    }
  };

  const handleRevoke = (id: number, name: string) => {
    revoke.mutate(
      { id },
      {
        onSuccess: () => {
          toast({ title: "App revoked", description: `${name} can no longer access your data.` });
          queryClient.invalidateQueries({ queryKey: getListConnectedAppsQueryKey() });
        },
        onError: (err) => {
          toast({
            title: "Failed to revoke",
            description: err instanceof Error ? err.message : "Try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Connect to Claude</h1>
        <p className="text-sm text-muted-foreground">
          Connect Claude (or any MCP client) to TIGON Nexus and ask questions about your marketing
          data in natural language.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plug className="h-5 w-5 text-primary" /> MCP server URL
          </CardTitle>
          <CardDescription>Add this URL as a custom connector in Claude.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-sm text-foreground">
              {MCP_URL}
            </code>
            <Button variant="outline" size="sm" onClick={copyUrl}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span className="ml-1">{copied ? "Copied" : "Copy"}</span>
            </Button>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <p className="text-muted-foreground">
                Connections are <span className="font-medium text-foreground">read-only</span> and
                scoped to your account. You can revoke access at any time below.
              </p>
            </div>
          </div>

          <ol className="space-y-2">
            {STEPS.map((step, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {i + 1}
                </span>
                <span className="text-muted-foreground">{step}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connected apps</CardTitle>
          <CardDescription>Apps you have authorized to access TIGON Nexus.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : apps.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No connected apps yet. Add the MCP server URL above to Claude to get started.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="App" sortKey="app" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Access" sortKey="access" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Connected" sortKey="connected" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <SortableHeader label="Last used" sortKey="lastUsed" activeKey={sortKey} dir={sortDir} onSort={toggleSort} align="left" />
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((app) => (
                  <TableRow key={app.id}>
                    <TableCell className="font-medium text-foreground">{app.clientName}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{app.scope ?? "mcp:read"}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDistanceToNow(new Date(app.createdAt), { addSuffix: true })}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {app.lastUsedAt
                        ? formatDistanceToNow(new Date(app.lastUsedAt), { addSuffix: true })
                        : "Never"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => handleRevoke(app.id, app.clientName)}
                        disabled={revoke.isPending}
                      >
                        <Trash2 className="h-4 w-4" />
                        <span className="ml-1">Revoke</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
