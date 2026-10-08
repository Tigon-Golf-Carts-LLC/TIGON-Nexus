import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListReplitProjects,
  useCreateReplitProject,
  useDeleteReplitProject,
  useVerifyReplitProject,
  useFixAndDeployReplitProject,
  useListReplitFixJobs,
  useListWebsites,
  getListReplitProjectsQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Wrench, Plus, Trash2, CheckCircle2, XCircle, Clock, Loader2, Rocket, RefreshCw, ChevronDown, ChevronUp } from "lucide-react";

function JobStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "pending":
      return <Badge variant="secondary" className="gap-1"><Clock className="h-3 w-3" />Pending</Badge>;
    case "running":
      return <Badge variant="secondary" className="gap-1 bg-blue-500/10 text-blue-400 border-blue-500/20"><Loader2 className="h-3 w-3 animate-spin" />Running</Badge>;
    case "completed":
      return <Badge variant="secondary" className="gap-1 bg-emerald-500/10 text-emerald-400 border-emerald-500/20"><CheckCircle2 className="h-3 w-3" />Completed</Badge>;
    case "failed":
      return <Badge variant="destructive" className="gap-1"><XCircle className="h-3 w-3" />Failed</Badge>;
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

function ProjectJobHistory({ projectId }: { projectId: number }) {
  const { data: jobs, isLoading } = useListReplitFixJobs(projectId);
  const [expanded, setExpanded] = useState(false);

  if (isLoading) return <div className="text-xs text-muted-foreground px-1">Loading jobs…</div>;
  if (!jobs || jobs.length === 0) return <div className="text-xs text-muted-foreground px-1">No fix jobs yet.</div>;

  const shown = expanded ? jobs : jobs.slice(0, 3);

  return (
    <div className="space-y-2">
      {shown.map((job) => (
        <div key={job.id} className="rounded border border-border bg-muted/30 px-3 py-2 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-y-2 gap-2">
            <JobStatusBadge status={job.status} />
            <span className="text-muted-foreground">{new Date(job.createdAt).toLocaleString()}</span>
          </div>
          {job.summary && <p className="text-foreground leading-snug">{job.summary}</p>}
          {job.error && <p className="text-destructive leading-snug">{job.error}</p>}
        </div>
      ))}
      {jobs.length > 3 && (
        <button
          onClick={() => setExpanded((e) => !e)}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          {expanded ? "Show less" : `Show ${jobs.length - 3} more`}
        </button>
      )}
    </div>
  );
}

function ProjectCard({ project }: { project: { id: number; name: string; replId: string; replSlug?: string | null; websiteId?: number | null; websiteDomain?: string | null; status: string; lastFixAt?: string | null; lastDeployAt?: string | null } }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const deleteProject = useDeleteReplitProject();
  const verifyProject = useVerifyReplitProject();
  const fixAndDeploy = useFixAndDeployReplitProject();
  const [showJobs, setShowJobs] = useState(false);
  const [fixing, setFixing] = useState(false);

  const handleDelete = () => {
    if (!confirm(`Remove "${project.name}" from TIGON Nexus? The Replit project itself won't be affected.`)) return;
    deleteProject.mutate(
      { id: project.id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListReplitProjectsQueryKey() });
          toast({ title: "Project removed" });
        },
        onError: () => toast({ title: "Failed to remove project", variant: "destructive" }),
      },
    );
  };

  const handleVerify = () => {
    verifyProject.mutate(
      { id: project.id },
      {
        onSuccess: (result) => {
          queryClient.invalidateQueries({ queryKey: getListReplitProjectsQueryKey() });
          if ((result as { ok?: boolean }).ok) {
            toast({ title: "Connection verified", description: "API token is valid." });
          } else {
            toast({ title: "Connection failed", description: (result as { error?: string }).error ?? "Token may be expired.", variant: "destructive" });
          }
        },
      },
    );
  };

  const handleFixAndDeploy = () => {
    setFixing(true);
    setShowJobs(true);
    fixAndDeploy.mutate(
      { id: project.id },
      {
        onSuccess: () => {
          toast({ title: "Fix job started", description: "AI is analyzing and fixing the site. Check job history below." });
          const poll = setInterval(() => {
            queryClient.invalidateQueries({ queryKey: [`/api/replit-projects/${project.id}/jobs`] });
          }, 3000);
          setTimeout(() => clearInterval(poll), 120000);
          setFixing(false);
        },
        onError: (err: unknown) => {
          const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Failed to start fix job.";
          toast({ title: "Could not start fix", description: msg, variant: "destructive" });
          setFixing(false);
        },
      },
    );
  };

  const statusColor =
    project.status === "connected"
      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
      : project.status === "error"
        ? "bg-destructive/10 text-destructive border-destructive/20"
        : "bg-muted text-muted-foreground";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded bg-[#F26207]/10 flex items-center justify-center flex-shrink-0">
              <svg className="h-4 w-4 text-[#F26207]" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm-1.25 17.292l-4.5-4.364 1.857-1.858 2.643 2.506 5.643-5.784 1.857 1.857-7.5 7.643z" />
              </svg>
            </div>
            <div className="min-w-0">
              <CardTitle className="text-base truncate">{project.name}</CardTitle>
              <CardDescription className="text-xs truncate">{project.replSlug ?? project.replId}</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className={statusColor}>{project.status}</Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {project.websiteDomain && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Linked site:</span>
            <span className="font-medium">{project.websiteDomain}</span>
          </div>
        )}
        {!project.websiteId && (
          <p className="text-xs text-amber-400">⚠ No website linked — connect this project to a site for AI-powered fixes.</p>
        )}
        <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
          {project.lastFixAt && (
            <div>Last fix: <span className="text-foreground">{new Date(project.lastFixAt).toLocaleDateString()}</span></div>
          )}
          {project.lastDeployAt && (
            <div>Last deploy: <span className="text-foreground">{new Date(project.lastDeployAt).toLocaleDateString()}</span></div>
          )}
        </div>
      </CardContent>

      <CardFooter className="flex flex-col gap-3 pt-0">
        <div className="flex gap-2 w-full">
          <Button
            className="flex-1 gap-1.5"
            disabled={!project.websiteId || fixing}
            onClick={handleFixAndDeploy}
          >
            {fixing ? (
              <><Loader2 className="h-4 w-4 animate-spin" />Fixing…</>
            ) : (
              <><Wrench className="h-4 w-4" />Fix &amp; Deploy</>
            )}
          </Button>
          <Button variant="outline" size="icon" onClick={handleVerify} title="Verify connection">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={handleDelete} title="Remove project">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>

        <button
          onClick={() => setShowJobs((v) => !v)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
        >
          {showJobs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {showJobs ? "Hide job history" : "Show job history"}
        </button>

        {showJobs && <ProjectJobHistory projectId={project.id} />}
      </CardFooter>
    </Card>
  );
}

function ConnectDialog() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const createProject = useCreateReplitProject();
  const { data: websites } = useListWebsites();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [replId, setReplId] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [websiteId, setWebsiteId] = useState<string>("none");

  const handleSubmit = () => {
    if (!name.trim() || !replId.trim() || !apiToken.trim()) return;
    createProject.mutate(
      {
        data: {
          name: name.trim(),
          replId: replId.trim(),
          apiToken: apiToken.trim(),
          websiteId: websiteId && websiteId !== "none" ? Number(websiteId) : null,
        },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListReplitProjectsQueryKey() });
          toast({ title: "Replit project connected", description: `"${name}" is now linked to TIGON Nexus.` });
          setOpen(false);
          setName(""); setReplId(""); setApiToken(""); setWebsiteId("");
        },
        onError: (err: unknown) => {
          const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Could not connect to that Replit project.";
          toast({ title: "Connection failed", description: msg, variant: "destructive" });
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="gap-1.5">
          <Plus className="h-4 w-4" />
          Connect Replit Project
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Connect a Replit Project</DialogTitle>
          <DialogDescription>
            Link another Replit project so TIGON Nexus can auto-fix SEO and content issues and redeploy it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label>Project Name</Label>
            <Input
              placeholder="My Golf Cart Site"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Repl ID or Repl URL</Label>
            <Input
              placeholder="abc123def or https://replit.com/@user/repl-name"
              value={replId}
              onChange={(e) => {
                let v = e.target.value.trim();
                const match = v.match(/replit\.com\/@[^/]+\/([^/?#]+)/);
                if (match) v = match[1];
                setReplId(v);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Find this in your Replit project URL: replit.com/@user/<strong>repl-name</strong>
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Replit API Token</Label>
            <Input
              type="password"
              placeholder="replit_pat_…"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Generate a Personal Access Token at{" "}
              <a href="https://replit.com/account#tokens" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                replit.com/account#tokens
              </a>
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Link to Website <span className="text-muted-foreground">(optional)</span></Label>
            <Select value={websiteId} onValueChange={setWebsiteId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a tracked website…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {websites?.map((site) => (
                  <SelectItem key={site.id} value={String(site.id)}>
                    {site.domain}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Required for the Fix &amp; Deploy button to use TIGON Nexus SEO data.
            </p>
          </div>

          <Button
            className="w-full gap-1.5"
            onClick={handleSubmit}
            disabled={!name.trim() || !replId.trim() || !apiToken.trim() || createProject.isPending}
          >
            {createProject.isPending ? (
              <><Loader2 className="h-4 w-4 animate-spin" />Connecting…</>
            ) : (
              <><Rocket className="h-4 w-4" />Connect &amp; Verify</>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function ReplitProjects() {
  const { data: projects, isLoading } = useListReplitProjects();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-y-2 gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Replit Projects</h1>
          <p className="text-muted-foreground mt-2">
            Connect other Replit projects. Hit <strong>Fix &amp; Deploy</strong> to auto-apply SEO and content fixes based on TIGON Nexus intelligence, then redeploy the site.
          </p>
        </div>
        <ConnectDialog />
      </div>

      <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 text-sm space-y-1">
        <p className="font-medium text-primary flex items-center gap-1.5"><Wrench className="h-4 w-4" />How it works</p>
        <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
          <li>Connect a Replit project and link it to a tracked website.</li>
          <li>TIGON Nexus pulls open SERP recommendations + crawl issues for that site.</li>
          <li>AI reads the project's files and generates precise edits (meta tags, H1s, content, structured data).</li>
          <li>Edits are written back to the Replit project and a deployment is triggered automatically.</li>
        </ol>
      </div>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-lg" />
          ))}
        </div>
      ) : projects && projects.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => (
            <ProjectCard key={project.id} project={project} />
          ))}
        </div>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center gap-3">
            <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center">
              <Rocket className="h-6 w-6 text-muted-foreground" />
            </div>
            <div>
              <p className="font-medium">No Replit projects connected</p>
              <p className="text-sm text-muted-foreground mt-1">
                Connect your first project and link it to a tracked website to start using auto-fix.
              </p>
            </div>
            <ConnectDialog />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
