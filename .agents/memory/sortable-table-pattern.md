---
name: Command-center sortable table pattern
description: Shared client-side table sorting utilities and the NoInfer generic gotcha.
---

# Sortable tables in command-center

All data tables use shared utilities:
- `src/hooks/useSortableTable.ts` — `useSortableTable(rows, accessors, { initialKey, initialDir })`
  returns `{ sorted, sortKey, sortDir, toggleSort }`. Map over `sorted`, never the
  original array. Empties always sort last; numbers compare numerically, strings via
  localeCompare(numeric:true).
- `src/components/SortableHeader.tsx` — clickable TableHead with arrow indicators;
  pass `align="right"` for numeric columns to match right-aligned cells.

**NoInfer gotcha (the non-obvious bit):** the generic key type `K` must be inferred
ONLY from the `accessors` map, not from `initialKey`. Without it, TS infers `K` from
`initialKey` (a single literal) and rejects the accessors map keys with TS2353. Fix:
type the options as `UseSortableTableOptions<NoInfer<K>>`.
**Why:** keeps callers from having to annotate the key union explicitly; one wrong
inference site broke typecheck across every consumer file at once.
**How to apply:** if you add another generic hook where one param should define the
type and another should only consume it, wrap the consuming param in `NoInfer<>`.

**Accessor rules:** date columns return raw ISO string or `.getTime()`, NOT the
formatted display string. Badge/status columns sort by the underlying enum/string,
not rendered label. Action/checkbox/select columns stay plain `<TableHead>`.

**DigitalAssets is a hybrid:** server-sortable keys
(`domain/clicks/impressions/sessions/lastSynced`) go to the API; client-only keys
(`gscHealth/status/pos/tags`) are sorted in a local `tableRows` memo. `Set.has()`
does not narrow types — narrow the server subset with explicit `===` checks so the
literal union stays assignable to `ListWebsitesSortBy` (not exported from the barrel).
