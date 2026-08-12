---
name: OAuth connections flow
description: How real Google OAuth connect works for GA/GSC (and other Google products), the multi-provider OAuth dispatch (Meta/X/LinkedIn), token-based connect, multi-account support, and the state-signing security model.
---

# Real Google OAuth connections

The Connections Hub uses **real Google OAuth** (not demo). GA, GSC, YouTube and
Merchant Center are distinct *products* the user connects separately, but they
ALL share one Google Cloud OAuth client stored under the single `"google"`
platform_credentials row (only the requested scopes differ per product).
**Gotcha (two places must agree):** (1) `credentialPlatformFor(product)` MUST
map every member of `GOOGLE_PRODUCTS` to `"google"`. If YouTube/Merchant Center
fall through to return their own name, `initiate` looks up a non-existent
`"youtube"` credential and 400s with "This platform isn't configured yet" even
though GA/GSC connect fine. (2) The Platform Credentials wizard (`PLATFORMS` in
`routes/platformCredentials.ts`) must NOT list youtube/merchant_center as their
own OAuth credential cards — only ONE `google` card. Otherwise they show "not
configured" while the runtime actually uses the `google` row. Keep both in
lockstep with `GOOGLE_PRODUCTS`.

## Multi-provider + token connect (every card connects by clicking)

There are two connect mechanisms, picked by the platform's `type`:

- **OAuth platforms** (`OAUTH_PRODUCTS`): Google products (GA/GSC/YouTube/
  merchant_center) plus Meta, X, LinkedIn. `initiate` builds the provider auth
  URL; the single callback **dispatches by provider** to an `exchangeX` fn
  (`exchangeGoogle`/`exchangeMeta`/`exchangeLinkedIn`/`exchangeX`) that returns a
  normalized `{account}` or `{error}`. A shared upsert then writes the connection.
  - Each provider exchange returns a `NormalizedAccount` (externalAccountId,
    accountName/accountEmail, tokens, expiresIn, scope, propertyCount) so the
    upsert + audit + annotation code is provider-agnostic.
  - **Connected Google accounts are NOT domain-restricted**:
    `exchangeGoogle` accepts any Gmail / Workspace account so the team can link
    arbitrary accounts (any external Gmail/Workspace mailbox) as data sources.
    No `hd=` param on the auth URL either. The
    @tigongolfcarts.com restriction now lives ONLY in app sign-in (`routes/me.ts`
    `/me/provision`) and the MCP connector (`mcp/auth.ts`, `oauth.ts`) — keep those.
    **Why:** sign-in gates who can use the app; connections only gate which external
    data sources are linked. The two are independent. NOTE: Google itself still
    blocks non-Workspace Gmail unless the Cloud OAuth consent screen is **External**
    (with those Gmails as test users) or the app is published — a user-side config.
  - **X uses PKCE S256**: `initiate` generates a verifier, stores it in the
    HMAC-signed `state` (`OAuthState.codeVerifier`), and sends the S256
    challenge; the callback reads the verifier back from state for the exchange.
    (An earlier impl using `code_challenge_method=plain` was wrong.)

- **Token platforms** (`TOKEN_PLATFORMS` / `TOKEN_PLATFORM_LABELS`): Cloudflare,
  Bing, Yandex, google_ads, microsoft_ads, callrail, google_business. These have
  no OAuth round-trip. `POST /connections/token` (`connectWithToken`,
  `TokenConnectInput {platform, apiToken, accountLabel?}`) encrypts the token and
  upserts the connection by `(platform, accountLabel)`. Token is stored directly
  on the **connection row**, NOT in platform_credentials — this keeps each card
  self-contained ("connect by clicking"). Cloudflare is live-verified
  (`/user/tokens/verify` + zone count); the rest are presence-checked only.
  - **Connections are org-wide SHARED team resources, not per-user.** Both the
    OAuth callback and the token endpoint upsert by `(platform, externalAccountId)`
    with NO `userId` in the lookup, and set `userId` to the current actor on every
    update; all mutations are gated only by `requireAuth` (any @tigongolfcarts.com
    user). So re-connecting a platform refreshes the one shared org connection by
    design — this is intentional, not a per-user takeover bug. Do NOT add per-user
    scoping to the token path without also changing the OAuth path; it would create
    duplicate rows per user for the same org account.
  - `initiate` **rejects token platforms with 400** — the frontend must call the
    token endpoint, not the OAuth initiate. Frontend opens a token-entry dialog
    (Connections.tsx) for both first connect and per-card Reconnect when the
    PLATFORMS def `type === 'token'`.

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
  attacker can bind their `code`+`state` to a different signed-in app user.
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

- **Every Google API call site must go through `getValidGoogleAccessToken`**
  (lib/googleAuth.ts) — Google access tokens expire hourly. Discovery engine +
  YouTube/Merchant Center routes once used the raw stored token and 401'd on
  every run, making connections look permanently broken. Only Cloudflare/token
  platforms may decrypt the stored token directly.

- `redirect_uri` must be byte-identical between initiate and callback; both
  derive it from `x-forwarded-host`/`x-forwarded-proto`. It must also be
  registered in the Google Cloud console as
  `https://<domain>/api/connections/oauth/callback`.
- propertyCount in the callback is best-effort (GSC `sites.list` / GA
  `accountSummaries`) and must never be fatal — defaults to 0.
- Real end-to-end can't be tested without live Google credentials; verify the
  non-happy paths (unsigned/expired state, missing code, denied) via the
  redirect Location header.
