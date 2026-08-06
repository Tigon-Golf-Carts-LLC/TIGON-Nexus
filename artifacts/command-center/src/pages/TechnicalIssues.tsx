import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  useListTechnicalIssues,
  getListTechnicalIssuesQueryKey,
  useRunTechnicalCrawl,
  useGetMe,
  type TechnicalIssue,
  type ListTechnicalIssuesSeverity,
} from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import { Wrench, RefreshCw, Download, ExternalLink, ArrowUpDown } from "lucide-react";
import { format, parseISO } from "date-fns";
import { exportToCsv } from "@/lib/exportCsv";
import { useToast } from "@/hooks/use-toast";
import { websitePath } from "@/lib/websiteSlug";

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const SEVERITY_STYLE: Record<string, string> = {
  critical: "bg-destructive/15 text-destructive border-destructive/30",
  high: "bg-orange-500/15 text-orange-500 border-orange-500/30",
  medium: "bg-amber-500/15 text-amber-500 border-amber-500/30",
  low: "bg-muted text-muted-foreground border-border",
};

function humanizeIssueType(issueType: string): string {
  return issueType
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

type SortKey = "severity" | "domain" | "issueType" | "crawlDate";

export default function TechnicalIssues() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  const [severity, setSeverity] = useState<"all" | ListTechnicalIssuesSeverity>("all");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("severity");
  const [sortAsc, setSortAsc] = useState(true);

  const params = {
    ...(severity !== "all" ? { severity } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  };

  const { data: issues, isLoading } = useListTechnicalIssues(params, {
    query: { queryKey: getListTechnicalIssuesQueryKey(params) },
  });

  const runCrawl = useRunTechnicalCrawl();

  const handleRunCrawl = () => {
    runCrawl.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListTechnicalIssuesQueryKey() });
      },
    });
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const sorted = useMemo(() => {
    const rows = [...(issues ?? [])];
    rows.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "severity":
          cmp = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
          break;
        case "domain":
          cmp = a.domain.localeCompare(b.domain);
          break;
        case "issueType":
          cmp = a.issueType.localeCompare(b.issueType);
          break;
        case "crawlDate":
          cmp = a.crawlDate.localeCompare(b.crawlDate);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return rows;
  }, [issues, sortKey, sortAsc]);

  const handleExport = () => {
    const downloaded = exportToCsv("technical-issues", sorted, [
      { header: "Domain", accessor: (r: TechnicalIssue) => r.domain },
      { header: "Severity", accessor: (r: TechnicalIssue) => r.severity },
      { header: "Issue Type", accessor: (r: TechnicalIssue) => humanizeIssueType(r.issueType) },
      { header: "Page", accessor: (r: TechnicalIssue) => r.pageUrl },
      { header: "Detail", accessor: (r: TechnicalIssue) => r.detail },
      { header: "Crawl Date", accessor: (r: TechnicalIssue) => r.crawlDate },
    ]);
    if (!downloaded) {
      toast({ title: "Nothing to export", description: "No issues match the current filters.", variant: "destructive" });
    }
  };

  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const i of issues ?? []) {
      if (i.severity in c) c[i.severity as keyof typeof c] += 1;
    }
    return c;
  }, [issues]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Wrench className="h-7 w-7" /> Technical Issues
          </h1>
          <p className="text-muted-foreground mt-2">
            Portfolio-wide technical SEO findings from the latest crawls across all sites.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={!sorted.length}>
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </Button>
          {isAdmin && (
            <Button onClick={handleRunCrawl} disabled={runCrawl.isPending}>
              <RefreshCw className={`h-4 w-4 mr-2 ${runCrawl.isPending ? "animate-spin" : ""}`} />
              Run Crawl
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {(["critical", "high", "medium", "low"] as const).map((sev) => (
          <Card key={sev}>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground uppercase tracking-wider capitalize">{sev}</div>
              <div className="text-2xl font-bold">{counts[sev]}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <Input
              placeholder="Search domain, page, or detail…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:max-w-xs"
            />
            <Select value={severity} onValueChange={(v) => setSeverity(v as typeof severity)}>
              <SelectTrigger className="sm:w-[180px]">
                <SelectValue placeholder="Severity" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All severities</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isLoading ? (
            <Skeleton className="h-[400px] w-full" />
          ) : sorted.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("severity")}>
                      Severity <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("domain")}>
                      Website <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("issueType")}>
                      Issue <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead>Page</TableHead>
                  <TableHead>Detail</TableHead>
                  <TableHead>
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("crawlDate")}>
                      Crawled <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((issue, i) => (
                  <TableRow key={`${issue.websiteId}-${issue.issueType}-${issue.pageUrl}-${i}`}>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs capitalize ${SEVERITY_STYLE[issue.severity]}`}>
                        {issue.severity}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Link href={websitePath(issue.websiteId, issue.domain)} className="font-medium text-primary hover:underline inline-flex items-center gap-1">
                        {issue.domain} <ExternalLink className="h-3 w-3" />
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{humanizeIssueType(issue.issueType)}</TableCell>
                    <TableCell className="max-w-[220px] truncate" title={issue.pageUrl}>{issue.pageUrl}</TableCell>
                    <TableCell className="max-w-[280px] truncate text-muted-foreground" title={issue.detail}>{issue.detail}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {format(parseISO(issue.crawlDate), "MMM d, yyyy")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-12 text-muted-foreground">No technical issues match your filters.</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
