/**
 * Pure, framework-agnostic implementation of the chunked paging loop used by
 * the integrity-check history CSV export. Extracted from DataArchive so the
 * logic can be unit-tested without mounting a React component.
 *
 * Returns the collected rows, or `null` when the matching set is empty (so the
 * caller can show a "nothing to export" toast instead of writing a header-only
 * file).
 */

export type PageResult<TEntry> = { total: number; entries: TEntry[] };

export type FetchPage<TEntry, TFilters> = (
  params: TFilters & { limit: number; offset: number },
) => Promise<PageResult<TEntry>>;

export async function collectIntegrityHistoryPages<
  TEntry,
  TFilters extends object,
>(
  fetchPage: FetchPage<TEntry, TFilters>,
  filters: TFilters,
  pageSize: number,
  onProgress: (pct: number) => void,
): Promise<TEntry[] | null> {
  const all: TEntry[] = [];
  let offset = 0;
  let total: number | null = null;

  do {
    const page = await fetchPage({ ...filters, limit: pageSize, offset });

    if (total === null) {
      total = page.total;
      if (total === 0) return null;
    }

    all.push(...page.entries);
    offset += page.entries.length;

    onProgress(Math.min(99, Math.round((all.length / total) * 100)));

    // Stop as soon as the server returns a short page — that is the definitive
    // signal that we have reached the end of the matching set.
    if (page.entries.length < pageSize) break;
  } while (all.length < (total ?? 0));

  return all;
}
