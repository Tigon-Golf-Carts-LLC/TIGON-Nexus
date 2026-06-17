# Platform — CSV export & Theme

- **CSV export** — Client-side only (`src/lib/exportCsv.ts`); buttons on Audit Log, Sync Status, Dashboard fleet, and AI Usage. Central formula-injection guard in `escapeCell`. See `.agents/memory/audit-and-exports.md`.
- **Theme** — Real light/dark themes (`:root` light, `.dark` dark) persisted in localStorage (`src/lib/theme.ts`), initialized in `main.tsx` before render.
