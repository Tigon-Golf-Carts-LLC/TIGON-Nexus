---
name: Per-asset "Connect" buttons
description: Why per-asset platform cards connect via the global Connections page, not a per-asset credential.
---

# Per-asset "Connect" buttons (Website Detail)

The "not connected" platform cards on Website Detail (YouTube, Merchant Center,
Cloudflare/Edge & Security, CallRail) each have a Connect button that deep-links
to `/connections?platform=<id>`. Connections.tsx has a mount effect that reads
`?platform=<id>` and auto-starts that platform's flow (OAuth redirect for
type `oauth`, token dialog for type `token`), then strips the param.

**Why:** platform connections are account-wide (global), NOT per-asset. Providers
(Google, Cloudflare) do not issue per-domain credentials. An asset becomes
"connected" by auto-mapping to the global connection on sync (matching
youtubeChannelId / merchantCenterId / cloudflareZoneId by zone name). So
"connect this platform for this asset" can only mean "connect the account, then
the asset maps on next sync."

**How to apply:** new per-asset platform cards should link to the global
Connections flow, not invent a per-asset credential. The deep-link `platform`
id must match a PLATFORMS entry id in Connections.tsx. The auto-connect effect
must run after the `?connect=success|error` callback effect and skip when a
`connect` param is present, or the two effects fight over the URL.
