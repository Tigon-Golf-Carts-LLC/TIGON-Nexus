---
name: SSRF-safe server-side URL fetching
description: How to safely fetch user/content-supplied URLs from the API server (sitemap crawler and any similar feature)
---

# SSRF-safe server-side URL fetching

Any API-server feature that fetches a URL originating from user input or from
fetched content (sitemap crawler, link preview, webhook tester, etc.) is an SSRF
sink and must be guarded. Pre-validation alone is NOT enough.

**Rule:** validate at *connection* time, not just before the request.

**Why:** validating the host with a DNS lookup and then calling `fetch(url)`
leaves a DNS-rebinding/TOCTOU window — `fetch` re-resolves and may connect to a
different (private) IP than the one you validated. Code review will (correctly)
reject host-only pre-checks as exploitable.

**How to apply:**
- Reject non-http/https protocols; block non-public IPs (loopback, RFC1918,
  link-local incl. 169.254.169.254 metadata, CGNAT, ULA, multicast, reserved).
- Canonicalize IPv6 to raw bytes before range-checking — string matching misses
  uncompressed (`0:0:..:1`) and hex IPv4-mapped (`::ffff:7f00:1`) forms.
- Pin the connection: build an undici `Agent` with `connect.lookup` that
  re-resolves and rejects if ANY resolved address is non-public, then pass it as
  the `fetch` `dispatcher`. undici dials the addresses that lookup returns, so
  the connected IP is the validated one. Fail closed.
- Follow redirects manually (`redirect: "manual"`) and re-validate every hop.
- Restrict crawl scope to the configured host (apex/www-aware) so malicious
  content can't pivot the crawler to other hosts.
