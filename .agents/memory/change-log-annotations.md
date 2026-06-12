---
name: Change Log & Annotations
description: How the annotations/change-log feature merges two tables into one timeline and the invariants that keep it consistent.
---

# Change Log & Annotations (Phase 8.7)

A unified timeline of events correlated with traffic shifts. Two DB tables back it:
- `annotationsTable` — manual (CRUD) + auto-logged events (discoveries, connection changes). `source` is `manual` | `auto`.
- `algorithmUpdatesTable` — a seeded/updatable reference list of Google updates.

`getAnnotations()` MERGES both into one `AnnotationItem` list with a discriminating
`kind` field: `"annotation"` (from annotationsTable, editable) or `"algorithm"`
(derived from algorithmUpdatesTable, always read-only, scope global).

## Invariants (don't break these)
- **`source="auto"` rows are immutable** — PATCH/DELETE return 403. The frontend
  `canEdit()` mirrors this, and only shows edit/delete for `kind==="annotation" && source==="manual"`.
- **`kind="algorithm"` items have no editable backing annotation row** — never offer edit/delete for them; their `id` is the algorithm_updates id, NOT an annotations id.
- **Ownership gating**: PATCH/DELETE require creator (`createdByEmail === req.userEmail`) OR admin. Enforced server-side in `routes/annotations.ts`; client `canEdit` is cosmetic only.
- **Chart markers require exact date match**: recharts categorical X axis only renders a `ReferenceLine` whose `x` equals a real data point's `date`. `annotationMarkers(annotations, visibleDates)` filters to dates present in the rendered series — markers for out-of-window dates silently vanish (expected).
- **Auto-log helpers are best-effort**: `logDiscoveryAnnotation` / `logConnectionAnnotation` must never throw into the primary flow (discovery insert, connection connect/disconnect).

## Period semantics
`AnnotationPeriod` = `7d|30d|90d|all`. Default `all`. `periodFromDate` returns a
from-date (or null for `all`). The list endpoint and the timeline component both
default sensibly; site detail loads `period:"all"` so all markers can show on the chart.

## Why no service/seed mirror
Unlike other seeded layers (technical-seo, ai-visibility, paid-channels) there is
NO byte-identical service-vs-seed generator pair here — algorithm updates are a
static curated list and annotations are real user/auto rows, not deterministically
generated metrics. Don't look for a mirror.
