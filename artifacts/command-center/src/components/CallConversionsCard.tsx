import {
  useGetCallConversions,
  type CallConversionEntry,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Phone, PlayCircle, Plus } from "lucide-react";
import { Link } from "wouter";

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function sourceLabel(source: string): string {
  return source
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function CallConversionsCard({ websiteId }: { websiteId: number }) {
  const { data, isLoading } = useGetCallConversions({ period: "30d", websiteId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Phone className="h-5 w-5" /> Call Conversions (30d)
        </CardTitle>
        <CardDescription>Tracked phone calls from CallRail, attributed by source.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-[220px] w-full" />
        ) : data && data.totals.calls > 0 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-sm text-muted-foreground mb-1">Calls</div>
                <div className="text-2xl font-bold">{data.totals.calls.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground mb-1">Qualified</div>
                <div className="text-2xl font-bold">{data.totals.qualified.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground mb-1">Call Value</div>
                <div className="text-lg font-semibold">{money(data.totals.totalValue)}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground mb-1">Avg Duration</div>
                <div className="text-lg font-semibold">{fmtDuration(data.totals.avgDurationSec)}</div>
              </div>
            </div>

            {data.bySource.length > 0 && (
              <div>
                <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">
                  By Source
                </h4>
                <div className="space-y-2">
                  {data.bySource.map((s) => (
                    <div key={s.source} className="flex items-center justify-between text-sm">
                      <span>{sourceLabel(s.source)}</span>
                      <span className="font-medium">
                        {s.calls} calls · {money(s.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.recent.length > 0 && (
              <div>
                <h4 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider">
                  Recent Calls
                </h4>
                <div className="space-y-2">
                  {data.recent.slice(0, 5).map((c: CallConversionEntry) => (
                    <div key={c.id} className="flex items-center justify-between text-sm gap-3">
                      <span className="font-mono text-xs">{c.callerMasked}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="outline" className="text-xs">
                          {sourceLabel(c.source)}
                        </Badge>
                        <span className="text-muted-foreground">{fmtDuration(c.durationSec)}</span>
                        {c.value != null && (
                          <span className="font-medium text-emerald-500">{money(c.value)}</span>
                        )}
                        {c.recordingUrl && (
                          <a
                            href={c.recordingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Listen to call recording"
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <PlayCircle className="h-4 w-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-6 text-muted-foreground text-sm">
            <Phone className="h-8 w-8 mx-auto mb-2 opacity-20" />
            <div>No tracked calls for this site.</div>
            <Button asChild size="sm" variant="outline" className="mt-3">
              <Link href="/connections?platform=callrail">
                <Plus className="h-3.5 w-3.5 mr-1" /> Connect CallRail
              </Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
