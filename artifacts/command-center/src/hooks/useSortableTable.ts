import { useMemo, useState } from "react";

export type SortDir = "asc" | "desc";

export type SortValue = string | number | boolean | null | undefined;

export interface SortableTableState<K extends string> {
  sortKey: K | null;
  sortDir: SortDir;
  toggleSort: (key: K) => void;
}

export interface UseSortableTableOptions<K extends string> {
  initialKey?: K | null;
  initialDir?: SortDir;
}

function compareValues(a: SortValue, b: SortValue, dir: SortDir): number {
  const factor = dir === "asc" ? 1 : -1;

  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // empties always sort last regardless of direction
  if (bEmpty) return -1;

  if (typeof a === "number" && typeof b === "number") {
    return (a - b) * factor;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return (Number(a) - Number(b)) * factor;
  }
  return (
    String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: "base",
    }) * factor
  );
}

/**
 * Generic client-side table sorting.
 *
 * @param rows the data to sort (kept immutable)
 * @param accessors map of sort key -> value extractor for a row
 * @param options initial sort key/direction
 */
export function useSortableTable<T, K extends string>(
  rows: T[],
  accessors: Record<K, (row: T) => SortValue>,
  options: UseSortableTableOptions<NoInfer<K>> = {},
): { sorted: T[] } & SortableTableState<K> {
  const [sortKey, setSortKey] = useState<K | null>(options.initialKey ?? null);
  const [sortDir, setSortDir] = useState<SortDir>(options.initialDir ?? "asc");

  const toggleSort = (key: K) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const sorted = useMemo(() => {
    if (!sortKey) return rows;
    const accessor = accessors[sortKey];
    if (!accessor) return rows;
    return [...rows].sort((a, b) =>
      compareValues(accessor(a), accessor(b), sortDir),
    );
    // accessors is recreated each render by callers; intentionally excluded so
    // sorting only recomputes when the data or the chosen key/direction change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortKey, sortDir]);

  return { sorted, sortKey, sortDir, toggleSort };
}
