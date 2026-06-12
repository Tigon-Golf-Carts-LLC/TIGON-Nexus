---
name: Google platform-ID normalization
description: Why GSC and GA share one "google" OAuth/credential identity in connections.
---

# Google Search Console + Google Analytics map to a single "google" platform

The Connections UI lists "Google Search Console" (`google_search_console`) and
"Google Analytics" (`google_analytics`) as separate picker entries, but they share a
single Google OAuth flow (combined `webmasters.readonly` + `analytics.readonly` scopes)
and a single `platformCredentialsTable` row keyed `platform = "google"`.

**Rule:** anything that looks up Google credentials or builds the Google OAuth URL must
normalize `google_search_console` / `google_analytics` → `"google"` first. The
`/connections/oauth/initiate` handler does this; the discovery engine accepts both
`google` and `google_search_console` as GSC sources.

**Why:** without normalization, a credential lookup keyed on the raw picker ID finds no
row and the connect flow 400s ("Platform credentials not configured") or falls through
to a manual-URL stub instead of real OAuth.

# Google-family OAuth platforms share one auth endpoint, differ only by scope

`google`, `youtube`, and `merchant_center` are all Google OAuth platforms but each has
its OWN `platformCredentialsTable` row (separate client ID/secret) — unlike GSC/GA which
collapse into `google`. The `/connections/oauth/initiate` handler builds the auth URL
from a `googleScopes` map (google → webmasters+analytics; youtube → youtube.readonly +
yt-analytics.readonly; merchant_center → content), always appending userinfo.email/profile.

**Rule:** when adding a new Google-based platform, add a `googleScopes` entry — do NOT
let it fall through the `else` branch, which emits an internal `/connections?...manual=true`
stub URL instead of a real Google handshake. A platform declared `oauthSupported: true`
in `platformCredentials.ts` MUST have a matching real auth-URL branch in `initiate`.
