---
name: Stale @workspace/db declaration output
description: Typecheck errors claiming schema exports don't exist usually mean lib/db's composite .d.ts output is stale.
---

Rule: if `tsc` in an artifact says `@workspace/db` has no exported member (or an insert rejects a column) that clearly exists in `lib/db/src/schema/*.ts`, rebuild the declarations with `npx tsc -b lib/db` from the repo root before assuming the schema is missing.

**Why:** `lib/db` has no `build` script, but TypeScript project references consume its emitted `dist/*.d.ts`, which goes stale after schema edits. Tests that mock `@workspace/db` still pass, masking the compile break — a completion review rejected work for exactly this.

**How to apply:** after touching `lib/db/src/schema`, run `npx tsc -b lib/db` and re-run the consumer's `tsc --noEmit` before marking work complete.
