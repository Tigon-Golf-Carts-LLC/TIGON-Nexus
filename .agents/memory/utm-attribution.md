---
name: UTM Attribution (Publisher Loop, Phase 8.5)
description: Eligibility & parity rules for the seeded UTM attribution layer in the Publisher.
---

# UTM Attribution

Seeded/deterministic attribution layer joining published social posts to GA4-style
sessions/conversions/revenue via UTM-tagged links. No live analytics.

## Eligibility rule (non-obvious)
Attribution rows are generated ONLY for posts that are published **and** have
`utmEnabled !== false`. A post with UTM disabled stores a bare landing URL and must
produce zero attributed sessions/conversions/revenue — otherwise it leaks into
reports, AI context, and the MCP tool.

**Why:** UTM-disabled posts have no tagging, so GA4 could not attribute them. An
earlier version generated rows for every published post regardless of `utmEnabled`,
which contradicted the `applyTaggedUrls` behavior in `routes/posts.ts`.

**How to apply:** The eligibility guard lives in two places that MUST stay mirrored:
`attributionService.ts` (`regenerateAttributionForPost`) and
`scripts/src/seedPhase85.ts`. Any change to the generator math or eligibility in one
must be copied byte-identically into the other, or runtime regeneration drifts from
the seed.

## Cache invalidation
The Publisher page must invalidate the attribution query key
(`getGetAttributionQueryKey()`) on any post mutation (publish/update/status), not just
the posts list, or published post cards show stale stats until navigation.
