# TIGON Nexus

A unified AI marketing intelligence and publishing platform for Tigon Golf Carts' internal team. Manage and monitor performance across 400+ websites from a single mission-control interface.

> The product is branded **TIGON Nexus** in all user-facing surfaces. The artifact/package directory remains `command-center` for stability.

## Quick start

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/command-center run dev` — run the frontend (port auto-assigned)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- Required env: `DATABASE_URL` — Postgres connection string

Full command reference, stack, and where things live: [docs/operations.md](docs/operations.md).

## Stack (summary)

pnpm workspaces · Node 24 · TypeScript 5.9 · Express 5 API · PostgreSQL + Drizzle · React + Vite + Tailwind v4 + shadcn/ui + Recharts · Clerk auth · Zod · Orval codegen · esbuild. Details in [docs/operations.md](docs/operations.md).

## Critical gotchas (read before editing)

- The API server uses cookie-based Clerk auth. Do NOT add Authorization headers or Bearer tokens for browser API calls.
- `pnpm --filter @workspace/db run push` must be run after schema changes before the API server picks them up.
- The Clerk proxy middleware must be mounted BEFORE body parsers in `app.ts`.
- Credentials are encrypted with `SESSION_SECRET` — changing this env var invalidates all stored platform credentials.

More architecture decisions and gotchas: [docs/architecture.md](docs/architecture.md).

## Documentation

- [docs/operations.md](docs/operations.md) — Run & operate, stack, where things live
- [docs/architecture.md](docs/architecture.md) — Architecture decisions, gotchas, pointers
- Product features:
  - [docs/features/core.md](docs/features/core.md) — Dashboard, Digital Assets, Website Detail
  - [docs/features/connections.md](docs/features/connections.md) — Connections Hub, Platform Credentials, User Management, Sync Status
  - [docs/features/ai.md](docs/features/ai.md) — AI Insights, Weekly Digest, AI Results, AI Usage
  - [docs/features/publishing.md](docs/features/publishing.md) — Publisher, UTM Attribution, Audit Log
  - [docs/features/mcp.md](docs/features/mcp.md) — Claude MCP Connector
  - [docs/features/search-intelligence.md](docs/features/search-intelligence.md) — Share of Voice, Technical SEO Health, AI Search Visibility
  - [docs/features/paid-reviews.md](docs/features/paid-reviews.md) — Paid Channels & Call Tracking, Reviews & Local Reputation
  - [docs/features/monitoring.md](docs/features/monitoring.md) — Alerting & Anomaly Detection, Change Log & Annotations, Historical Archive
  - [docs/features/platform.md](docs/features/platform.md) — CSV export, Theme

## User preferences

- **Global rule — asset URLs & downloads:** every asset (website) is addressed by a readable slug (domain with protocol/www stripped, dots→dashes, trailing `-com` dropped; e.g. `affordablegolfcartservice.com` → `/websites/affordablegolfcartservice`, `alpha.net` → `/websites/alpha-net`), and every downloaded file for an asset must start with the asset slug. Use `websitePath()` / `assetFileName()` / `useWebsiteRouteId()` from `artifacts/command-center/src/lib/websiteSlug.ts` — never a raw `/websites/${id}` template or an id-only filename. Old numeric URLs still resolve.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See the `clerk-auth` skill for auth setup and customization details
- See [docs/architecture.md](docs/architecture.md) for critical gotchas before editing auth, DB schema, or credentials
