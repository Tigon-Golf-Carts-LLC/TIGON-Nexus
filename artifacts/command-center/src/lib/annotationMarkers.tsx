import { ReferenceLine } from "recharts";
import type { Annotation } from "@workspace/api-client-react";

/**
 * Build recharts <ReferenceLine> markers for annotations that fall on dates
 * present in the chart's categorical X axis. Must be spread as direct children
 * of the chart (recharts only recognizes ReferenceLine as a direct child).
 *
 * `visibleDates` are the exact `date` values rendered on the X axis so markers
 * align to a data point (categorical axes require an exact match).
 */
export function annotationMarkers(
  annotations: Annotation[] | undefined,
  visibleDates: string[],
  yAxisId: string = "left",
) {
  if (!annotations?.length || !visibleDates.length) return [];
  const visible = new Set(visibleDates);
  return annotations
    .filter((a) => visible.has(a.date))
    .map((a) => {
      const isAlgo = a.kind === "algorithm";
      return (
        <ReferenceLine
          key={`ann-${a.kind}-${a.id}`}
          x={a.date}
          yAxisId={yAxisId}
          stroke={isAlgo ? "hsl(var(--chart-4))" : "hsl(var(--chart-5))"}
          strokeDasharray="4 3"
          strokeWidth={1.5}
          label={{
            value: isAlgo ? "G" : "★",
            position: "top",
            fontSize: 10,
            fill: "hsl(var(--muted-foreground))",
          }}
        />
      );
    });
}
