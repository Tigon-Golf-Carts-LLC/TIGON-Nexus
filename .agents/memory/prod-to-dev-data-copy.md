---
name: Copying production data into dev for visual testing
description: How to safely bulk-copy prod rows into the dev DB (read-only prod access) without breaking FKs, live dev background jobs, or agent tool CSV output.
---

When the user wants dev seeded with "the same data" as production so a feature is visible/demoable, `executeSql` only allows read-only SELECT against `environment: "production"` — there is no built-in prod→dev copy tool. Script it via `code_execution`.

**Approach that worked:**
1. Enumerate tables + FK edges (`information_schema.table_constraints` / `key_column_usage`), topologically sort so parents (e.g. `websites`) insert before children.
2. Per table: `SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM t ORDER BY id LIMIT n OFFSET o) t` against production, then `INSERT INTO t SELECT * FROM jsonb_populate_recordset(NULL::t, $1::jsonb) ON CONFLICT DO NOTHING` against dev, passing the JSON as a single string param cast to `::jsonb`.
3. Reset sequences after: `setval(pg_get_serial_sequence('t','id'), (SELECT MAX(id) FROM t))`.

**Why:** `jsonb_populate_recordset` lets Postgres do all type coercion (arrays, numerics, timestamps) — far safer than hand-building INSERT VALUES with manual SQL escaping. `ON CONFLICT DO NOTHING` (no target) makes every insert idempotent/resumable, which mattered because a single-script copy of tens of thousands of rows across dozens of tables reliably exceeds the 600s code_execution timeout — expect to resume mid-copy and re-run the same idempotent logic.

**Gotcha — CSV double-quote escaping in tool output:** `executeSql`'s `output` field returns CSV-style text, so a JSON string value gets wrapped in quotes with internal `"` doubled (`""`). Extracting the substring between the first `[` and last `]` and blindly treating it as JSON fails with "invalid input syntax for type json". Must run `.replace(/""/g, '"')` after slicing before parsing/passing it on.

**Gotcha — tables with live background writers:** operational/log tables (e.g. sync job history, audit logs) can be actively written by dev's own cron/scheduler even while websites/content tables are empty. Copying prod rows by literal `id` into those risks ID collisions with dev's organically-generated rows. Safer to skip copying tables that already have dev-native rows unrelated to the copy, and only ID-copy tables that started empty in dev.

**How to apply:** any future "sync/seed dev from prod" request — reuse this table-by-table jsonb pipeline rather than attempting `pg_dump`/`psql` against a production connection string (not available; prod access is only via the read-only `executeSql` replica).
