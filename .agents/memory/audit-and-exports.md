---
name: Audit log, exports & theme (Phase 6)
description: Conventions for the audit log, client-side CSV export, and the light/dark theme in Command Center.
---

# Audit log
- `writeAuditLog` is **best-effort**: it swallows DB errors via the logger and must never throw into a request path. Never `await` it in a way that can fail the user's action.
- Actor is a **snapshot**: store `actorEmail` text at write time (in addition to `actorUserId`) so the log survives user deletion/role changes. System-initiated events (cron sync) have `actorUserId`/`actorEmail` null → render as "system".
- Audit reads are admin-only server-side (`GET /audit-logs`); UI nav link is also admin-gated, but the server is authoritative.

# CSV export (client-side only)
- Lives in `artifacts/command-center/src/lib/exportCsv.ts` — no backend endpoint. All major tables export through this single util.
- **CSV formula injection is neutralized centrally in `escapeCell`**: any cell starting with `= + - @` (or a control char) is prefixed with a leading apostrophe before quote-escaping.
  - **Why:** exported strings (post titles, audit summaries) are user/attacker-controllable and would execute as formulas in Excel/Sheets otherwise.
  - **How to apply:** always route new exports through `exportToCsv`; never hand-roll CSV string building elsewhere.

# Theme
- `:root` is the **light** palette; `.dark` class holds the dark palette. `--radius` and any non-color tokens stay only in `:root` (the `.dark` class is additive, so they still apply in dark mode).
- Persistence: `src/lib/theme.ts` (`getStoredTheme`/`setStoredTheme`/`initTheme`, localStorage key `cc-theme`, default dark). `initTheme()` is called in `main.tsx` before render to avoid a flash.
