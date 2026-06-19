import {
  useGetWebsitePaidPerformance,
  type AdCampaignSummary,
  type BlendedKeyword,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Megaphone, AlertTriangle, Phone } from "lucide-react";
import { useSortableTable } from "@/hooks/useSortableTable";
import { SortableHeader } from "@/components/SortableHeader";

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function statusStyle(status: string): string {
  return status === "enabled"
    ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
    : "bg-muted text-muted-foreground border-border";
}

export function PaidPerformancePanel({ websiteId }: { websiteId: number }) {
  const { data, isLoading } = useGetWebsitePaidPerformance(websiteId);

  const {
    sorted: sortedCampaigns,
    sortKey: campaignSortKey,
    sortDir: campaignSortDir,
    toggleSort: toggleCampaignSort,
  } = useSortableTable(
    data?.campaigns ?? [],
    {
      name: (c) => c.name,
      status: (c) => c.status,
      cost: (c) => c.cost,
      conversions: (c) => c.conversions,
      roas: (c) => c.roas,
    },
    { initialKey: "cost", initialDir: "desc" },
  );

  const {
    sorted: sortedBlendedKeywords,
    sortKey: keywordSortKey,
    sortDir: keywordSortDir,
    toggleSort: toggleKeywordSort,
  } = useSortableTable(
    data?.blendedKeywords ?? [],
    {
      keyword: (k) => k.keyword,
      paidCost: (k) => k.paidCost,
      paidConversions: (k) => k.paidConversions,
      organicPosition: (k) => k.organicPosition ?? null,
      wastedSpend: (k) => k.wastedSpend,
    },
    { initialKey: "paidCost", initialDir: "desc" },
  );

  if (isLoading) {
    return <Skeleton className="h-[320px] w-full" />;
  }

  if (!data || !data.connected) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Megaphone className="h-5 w-5" /> Paid Channels
          </CardTitle>
          <CardDescription>No paid campaigns tracked for this site.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Megaphone className="h-5 w-5" /> Paid Channels (30d)
        </CardTitle>
        <CardDescription>
          Ad spend, ROAS, and blended paid/organic keyword overlap. Wasted-spend flags mark paid
          terms you already rank #1 for organically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wider">Spend</div>
            <div className="text-2xl font-bold">{money(data.totals.cost)}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wider">Conversions</div>
            <div className="text-2xl font-bold">{data.totals.conversions.toLocaleString()}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
              <Phone className="h-3 w-3" /> Calls
            </div>
            <div className="text-2xl font-bold">{data.totals.calls.toLocaleString()}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wider">ROAS</div>
            <div className="text-2xl font-bold">{data.totals.roas.toFixed(2)}×</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" /> Wasted Spend
            </div>
            <div className="text-2xl font-bold text-destructive">{money(data.wastedSpendTotal)}</div>
          </div>
        </div>

        {data.campaigns.length > 0 && (
          <div>
            <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">
              Campaigns
            </h4>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader
                    label="Campaign"
                    sortKey="name"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Status"
                    sortKey="status"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Spend"
                    sortKey="cost"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Conv."
                    sortKey="conversions"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                  <SortableHeader
                    label="ROAS"
                    sortKey="roas"
                    activeKey={campaignSortKey}
                    dir={campaignSortDir}
                    onSort={toggleCampaignSort}
                    align="right"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedCampaigns.map((c: AdCampaignSummary) => (
                  <TableRow key={c.campaignId}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-xs ${statusStyle(c.status)}`}>
                        {c.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">{money(c.cost)}</TableCell>
                    <TableCell className="text-right">{c.conversions}</TableCell>
                    <TableCell className="text-right">{c.roas.toFixed(2)}×</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {data.blendedKeywords.length > 0 && (
          <div>
            <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">
              Blended Paid + Organic Keywords
            </h4>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader
                    label="Keyword"
                    sortKey="keyword"
                    activeKey={keywordSortKey}
                    dir={keywordSortDir}
                    onSort={toggleKeywordSort}
                    align="left"
                  />
                  <SortableHeader
                    label="Paid Spend"
                    sortKey="paidCost"
                    activeKey={keywordSortKey}
                    dir={keywordSortDir}
                    onSort={toggleKeywordSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Paid Conv."
                    sortKey="paidConversions"
                    activeKey={keywordSortKey}
                    dir={keywordSortDir}
                    onSort={toggleKeywordSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Organic Pos."
                    sortKey="organicPosition"
                    activeKey={keywordSortKey}
                    dir={keywordSortDir}
                    onSort={toggleKeywordSort}
                    align="right"
                  />
                  <SortableHeader
                    label="Flag"
                    sortKey="wastedSpend"
                    activeKey={keywordSortKey}
                    dir={keywordSortDir}
                    onSort={toggleKeywordSort}
                    align="left"
                  />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedBlendedKeywords.map((k: BlendedKeyword, i: number) => (
                  <TableRow key={i} className={k.wastedSpend ? "bg-destructive/5" : undefined}>
                    <TableCell className="font-medium">{k.keyword}</TableCell>
                    <TableCell className="text-right">{money(k.paidCost)}</TableCell>
                    <TableCell className="text-right">{k.paidConversions}</TableCell>
                    <TableCell className="text-right">
                      {k.organicPosition != null ? k.organicPosition.toFixed(1) : "—"}
                    </TableCell>
                    <TableCell>
                      {k.wastedSpend && (
                        <Badge
                          variant="outline"
                          className="text-xs bg-destructive/15 text-destructive border-destructive/30"
                        >
                          Wasted spend
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
