# Operations

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/command-center run dev` — run the frontend (port auto-assigned)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Auth: Clerk (Google-only, restricted to @tigongolfcarts.com)
- Frontend: React + Vite, Tailwind v4, shadcn/ui, Recharts
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — Source of truth for all API endpoints
- `lib/db/src/schema/` — Database schema (users, connections, websites, metrics, sync jobs)
- `artifacts/api-server/src/routes/` — All API route handlers
- `artifacts/command-center/src/pages/` — All frontend pages
- `artifacts/command-center/src/components/` — Shared UI components
