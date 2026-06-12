import { AnnotationsTimeline } from "@/components/AnnotationsTimeline";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Globe, Sparkles, FileText } from "lucide-react";

export default function ChangeLog() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Change Log</h1>
        <p className="text-muted-foreground">
          Portfolio-wide timeline of events that move the needle — manual annotations plus
          auto-tracked Google algorithm updates, new-site discoveries, and connection changes.
          These events feed AI insights so traffic shifts can be attributed to a known cause.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-2">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <CardTitle className="text-sm font-medium">Algorithm updates</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Google core, spam, and reviews updates are tracked automatically and shown on every
            timeline and trend chart.
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-2">
            <Globe className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm font-medium">Global events</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Portfolio-wide changes — schema rollouts, connection changes, discoveries — that affect
            many sites at once.
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-2">
            <FileText className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm font-medium">Per-site annotations</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Site-specific events (redesigns, migrations, content pushes) live on each website's
            detail page alongside its trend chart.
          </CardContent>
        </Card>
      </div>

      <AnnotationsTimeline
        title="Portfolio Change Log"
        description="Global events and Google algorithm updates across the fleet. Add a portfolio-wide annotation to mark a change."
      />
    </div>
  );
}
