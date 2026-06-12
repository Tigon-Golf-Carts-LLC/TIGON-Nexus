---
name: MCP OAuth Connector (Phase 7)
description: Durable security/operational rules for the remote Claude MCP connector + in-house OAuth 2.1 authorization server.
---

# MCP OAuth Connector (Phase 7)

Remote MCP server at `/mcp` secured by an in-house OAuth 2.1 + DCR authorization server, bridged to
the existing Clerk session. OAuth protocol routes live OUTSIDE `/api` (well-known URIs must be at the
host root) and must be listed individually in the api-server artifact.toml paths; the user-facing
consent page is a frontend route that falls through the proxy and is Clerk-gated.

## Security rules (regressions here are exploitable — keep them true)
- **Never redirect the browser to a client-supplied redirect_uri without server-side validation.**
  Both approve AND deny go through the authenticated authorize endpoint, which only returns a
  redirect URL whose redirect_uri is registered for that client_id. A client-side deny redirect from
  query params is an open-redirect/phishing vector.
- **DCR must validate redirect_uris**: absolute https only; http allowed only for loopback; reject
  `javascript:`/`data:`; cap length + count.
- **The token endpoint must require an existing client for BOTH grant types** and return
  `401 invalid_client` if the client was deleted/revoked — do not fall back to a placeholder client.
- Tokens & auth codes are stored SHA-256-hashed (opaque, never JWT); codes are single-use; refresh =
  revoke old row + mint new pair; bearer resolver rejects revoked/expired.
- **Domain (@tigongolfcarts.com) must be re-enforced on EVERY MCP request** (in the bearer resolver),
  not only at authorize/consent time — a still-valid token must never grant access to an out-of-domain
  user whose access was later revoked by policy.

## Operational rules
- **All MCP tools are read-only** (DB reads only; the only writes are best-effort audit logs).
- **Every tool call is audit-logged with actor, tool name, AND parameters** (params truncated). If you
  add tools, keep params in the audit metadata.
- **Connected Apps listing is scoped to refresh-token lifetime, not access-token lifetime.** Access
  tokens are short (1h); scoping the list to access expiry would hide still-refreshable grants and
  make them un-revocable from the UI.
- The tool-registration wrapper types handler args loosely because the MCP SDK validates against each
  tool's zod inputSchema at runtime — don't fight the generic typing.
