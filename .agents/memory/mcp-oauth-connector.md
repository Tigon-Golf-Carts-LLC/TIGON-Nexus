---
name: MCP OAuth Connector (Phase 7)
description: Security model and gotchas for the remote Claude MCP connector + OAuth 2.1 authorization server in api-server.
---

# MCP OAuth Connector (Phase 7)

Remote MCP server at `/mcp` (StreamableHTTP, stateless) secured by an in-house OAuth 2.1 + DCR
authorization server, bridged to the existing Clerk session.

## Routing — protocol routes live OUTSIDE `/api`
- `/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`,
  `/oauth/register`, `/oauth/token`, `/oauth/revoke` are mounted at the host root (well-known URIs
  must be at root) and listed individually in `api-server/.replit-artifact/artifact.toml` paths.
- Both `.well-known/*` endpoints also serve RFC 8414 path-insertion variants (`.../mcp`) — some MCP
  clients probe those. If you add a discovery field, update the shared metadata helpers, not copies.
- The user-facing consent page `/oauth/authorize` is a FRONTEND route (command-center, falls through
  the proxy since it's not in the api-server toml paths). It is Clerk-gated and POSTs to the
  authenticated `POST /api/oauth/authorize`.

## Security rules that must hold (regressions here are exploitable)
- **No client-side redirects to client-supplied URIs.** Both approve AND deny go through
  `POST /api/oauth/authorize` (cookie auth + `@tigongolfcarts.com` re-enforced), which only ever
  returns a `redirectUrl` whose `redirect_uri` is registered for that `client_id`. A client-side
  `window.location = params.redirect_uri` deny flow is an open-redirect/phishing vector — do not
  reintroduce it.
- **DCR `/oauth/register` must validate redirect_uris** via `isValidRedirectUri` (oauthStore):
  absolute https only, http allowed only for loopback (localhost/127.0.0.1/[::1]); rejects
  `javascript:`/`data:`; caps array length. 
- Tokens & auth codes are stored SHA-256-hashed (opaque, never JWT), single-use codes, refresh
  rotation = revoke old row + mint new pair, bearer resolver checks revoked+expiry.

## MCP tools
- ALL tools are read-only (DB reads only; the only writes are best-effort audit logs per call).
- `registerReadTool` wrapper types the handler `args` as `any` (cast to the SDK `BaseToolCallback`).
  This is intentional: the MCP SDK validates args against each tool's zod `inputSchema` at runtime,
  so the generic friction with `objectOutputType` isn't worth fighting.
- Shared metric aggregation lives in `src/lib/aggregations.ts`, reused by both portfolio routes and
  MCP tools — keep them in sync there rather than duplicating.
