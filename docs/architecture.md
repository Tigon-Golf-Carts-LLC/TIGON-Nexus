# Architecture & Gotchas

## Architecture decisions

- Clerk auth with Google-only sign-in; domain restricted to @tigongolfcarts.com server-side via `/me/provision` endpoint
- First user to provision becomes Admin; subsequent users default to Viewer role
- Platform credentials (OAuth client ID/secret) are AES-256-CBC encrypted at rest using SESSION_SECRET
- API routes require Clerk JWT via cookie (no Bearer token in browser calls — cookie-based per Clerk docs)
- Portfolio data is computed on-the-fly from website aggregates (no separate portfolio table)
- AI Insights use a **Replit-managed Anthropic integration** (no bring-your-own key; billed to Replit credits). The Setup Wizard shows Anthropic as a managed, pre-configured card — its credentials cannot be edited via PUT.
- AI cost control: 6h cache per scope, in-flight locks (HTTP 409 on concurrent duplicate), and admin-only gating on forced/uncached generation + digest generation. See `.agents/memory/ai-cost-control.md`.

## Gotchas

- The API server uses cookie-based Clerk auth. Do NOT add Authorization headers or Bearer tokens for browser API calls.
- `pnpm --filter @workspace/db run push` must be run after schema changes before the API server picks them up
- The Clerk proxy middleware must be mounted BEFORE body parsers in app.ts
- Credentials are encrypted with `SESSION_SECRET` — changing this env var will invalidate all stored platform credentials

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See the `clerk-auth` skill for auth setup and customization details
