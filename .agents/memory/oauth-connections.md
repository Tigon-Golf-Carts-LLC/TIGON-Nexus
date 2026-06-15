---
name: OAuth connections flow
description: How real Google OAuth connect works for GA/GSC (and other Google products), multi-account support, and the state-signing security model.
---

# Real Google OAuth connections

The Connections Hub uses **real Google OAuth** (not demo). GA and GSC are
distinct *products* the user connects separately, but they share one Google
Cloud OAuth client stored under the single `"google"` platform_credentials row.

## Key decisions

- **Product vs credential split.** The connection row stores the specific
  product (`google_analytics` / `google_search_console`), while credential
  lookup maps both to `"google"` (`credentialPlatformFor`). Scopes are
  per-product (`scopesFor`).
  **Why:** lets one OAuth client back two product cards without merging them.

- **Multiple accounts per product** work because the connection upsert key is
  `(platform=product, externalAccountId=google sub)`, and the only unique DB
  constraint is on `platform_credentials.platform` (NOT on connections). Same
  Google account re-auth → refresh; different account → new row. The auth URL
  uses `prompt=consent select_account` so the user can pick another login.

- **State is HMAC-signed**, not plain base64 (`signPayload`/`verifyPayload` in
  `lib/crypto.ts`, keyed by SESSION_SECRET). The callback MUST verify the
  signature, enforce a TTL, and bind `state.userId` to the authenticated Clerk
  user before exchanging the code.
  **Why:** an unsigned state allows OAuth login-CSRF / account-linking — an
  attacker can bind their `code`+`state` to a different signed-in app user. A
  prior review failed the task for exactly this.
  **How to apply:** any new OAuth provider added here reuses the same signed
  state + user-binding checks; never trust decoded state contents directly.

- **Open-redirect guard** uses parsed exact origin equality
  (`new URL(redirectTo).origin === origin`), NOT `startsWith(origin)` — the
  prefix form is bypassable via `https://origin.evil.tld`.

- **Callback has NO requireAuth middleware.** It is a top-level browser GET
  (Clerk cookie present), so it calls `getAuth(req)` manually and **redirects**
  to the app with `?connect=error&reason=...` on every failure instead of
  returning JSON 401. Success → `?connect=success&platform=...`. The frontend
  reads these params, toasts, invalidates the connections query, and strips them.

## Gotchas

- `redirect_uri` must be byte-identical between initiate and callback; both
  derive it from `x-forwarded-host`/`x-forwarded-proto`. It must also be
  registered in the Google Cloud console as
  `https://<domain>/api/connections/oauth/callback`.
- propertyCount in the callback is best-effort (GSC `sites.list` / GA
  `accountSummaries`) and must never be fatal — defaults to 0.
- Real end-to-end can't be tested without live Google credentials; verify the
  non-happy paths (unsigned/expired state, missing code, denied) via the
  redirect Location header.
