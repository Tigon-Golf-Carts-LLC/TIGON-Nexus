---
name: Drizzle push & unique constraints
description: Why drizzle-kit push prompts interactively about unique constraints and how to make post-merge push run clean
---

**Rule:** `drizzle-kit push` matches unique constraints strictly by NAME, and adding a unique constraint to a populated table always triggers an interactive "truncate?" prompt — even with `--force`. In non-TTY contexts (post-merge setup) that prompt throws and the push silently applies nothing (exit code can still be 0).

**Why:** Post-merge setup ran with stdin closed; every mismatched unique-constraint name caused a TTY prompt, so schema changes stopped being applied after merges (Aug 2026).

**How to apply:**
- Column-level `.unique()` expects `<table>_<column>_unique`; DBs restored from dumps often have Postgres-default `<table>_<column>_key` names → fix with `ALTER TABLE … RENAME CONSTRAINT`.
- Table-level `unique("name")` that keeps re-prompting even when the constraint exists: convert schema to `uniqueIndex("name")` and swap the DB constraint for a same-name unique index (drop constraint + create unique index).
- Post-merge script needs `export CI=true` (pnpm prompts abort on no TTY otherwise).
- Verify with `CI=true pnpm --filter db push-force </dev/null` → must end with "Changes applied"/no prompt.
- Adding a NOT NULL column + unique index to a populated table: push can't do it non-interactively. Pattern: idempotent `DO $$` SQL file in `scripts/migrations/` run via psql in post-merge BEFORE push (add nullable col → backfill → dedupe keep-first → SET NOT NULL → CREATE UNIQUE INDEX IF NOT EXISTS), so push then sees no diff.
