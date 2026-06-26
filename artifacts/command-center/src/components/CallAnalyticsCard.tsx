import { useMemo, useState } from "react";
import {
  useGetCallAnalytics,
  getGetCallAnalyticsQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PhoneCall, PhoneIncoming, PhoneOutgoing, AlertCircle } from "lucide-react";
import { format, parseISO, subDays } from "date-fns";

type Preset = 7 | 30 | 90 | "custom";

function toIso(d: Date): string {
  return format(d, "yyyy-MM-dd");
}

function formatCallTime(raw: string | null | undefined): string {
  if (!raw) return "-";
  try {
    return format(parseISO(raw), "MMM d, h:mm a");
  } catch {
    return raw;
  }
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "-";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function CallAnalyticsCard({
  websiteId,
  phoneNumber,
}: {
  websiteId: number;
  phoneNumber: string;
}) {
  const [preset, setPreset] = useState<Preset>(30);
  const today = useMemo(() => new Date(), []);
  const [customStart, setCustomStart] = useState<string>(toIso(subDays(today, 30)));
  const [customEnd, setCustomEnd] = useState<string>(toIso(today));

  const { startDate, endDate } = useMemo(() => {
    if (preset === "custom") {
      return { startDate: customStart, endDate: customEnd };
    }
    return {
      startDate: toIso(subDays(today, preset)),
      endDate: toIso(today),
    };
  }, [preset, customStart, customEnd, today]);

  const params = { websiteId, startDate, endDate };
  const { data, isLoading, isError } = useGetCallAnalytics(params, {
    query: {
      enabled: !!websiteId && !!startDate && !!endDate,
      queryKey: getGetCallAnalyticsQueryKey(params),
    },
  });

  const presets: Preset[] = [7, 30, 90, "custom"];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <PhoneCall className="h-5 w-5 text-primary" /> Call Analytics
            </CardTitle>
            <CardDescription>
              Twilio call volume for{" "}
              <span className="font-medium text-foreground">{phoneNumber}</span>
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <Button
                key={String(p)}
                variant={preset === p ? "default" : "outline"}
                size="sm"
                onClick={() => setPreset(p)}
              >
                {p === "custom" ? "Custom" : `${p}d`}
              </Button>
            ))}
          </div>
        </div>
        {preset === "custom" && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={customStart}
              max={customEnd}
              onChange={(e) => setCustomStart(e.target.value)}
              className="w-40"
            />
            <span className="text-muted-foreground">to</span>
            <Input
              type="date"
              value={customEnd}
              min={customStart}
              max={toIso(today)}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="w-40"
            />
          </div>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : isError || !data?.available ? (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-4 py-6 text-sm text-muted-foreground">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {data?.message ?? "Call analytics are temporarily unavailable."}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-4">
              <div className="rounded-lg border bg-muted/20 p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <PhoneIncoming className="h-4 w-4 text-emerald-500" /> Inbound
                </div>
                <div className="mt-1 text-2xl font-bold">{data.inbound.toLocaleString()}</div>
              </div>
              <div className="rounded-lg border bg-muted/20 p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <PhoneOutgoing className="h-4 w-4 text-sky-500" /> Outbound
                </div>
                <div className="mt-1 text-2xl font-bold">{data.outbound.toLocaleString()}</div>
              </div>
              <div className="rounded-lg border bg-muted/20 p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <PhoneCall className="h-4 w-4 text-primary" /> Total
                </div>
                <div className="mt-1 text-2xl font-bold">{data.total.toLocaleString()}</div>
              </div>
            </div>

            <div>
              <h4 className="mb-3 text-sm font-medium uppercase tracking-wider text-muted-foreground">
                Recent Calls
              </h4>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Direction</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Duration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.recentCalls.length ? (
                    data.recentCalls.map((c) => (
                      <TableRow key={c.sid}>
                        <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                          {formatCallTime(c.startTime)}
                        </TableCell>
                        <TableCell className="text-sm capitalize">{c.direction}</TableCell>
                        <TableCell className="text-sm">{c.from}</TableCell>
                        <TableCell className="text-sm">{c.to}</TableCell>
                        <TableCell className="text-sm capitalize text-muted-foreground">
                          {c.status}
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">
                          {formatDuration(c.duration)}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="py-4 text-center text-muted-foreground">
                        No calls in this period.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
