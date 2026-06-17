---
name: Website metrics gotchas
description: Non-obvious truths about websites.healthScore and ctr7d that affect any UI surfacing them honestly.
---

# Website metrics gotchas

## `websites.healthScore` is unreliable for display
`healthScore` is `integer NOT NULL DEFAULT 50` and is only recomputed by
`healthService.recomputeHealthScore` (runs on crawl/sync). Sites that have never
been crawled/synced therefore read a flat **50**, which is NOT a real signal.

**Why:** users (correctly) called out "every site is 50%" as fabricated.
**How to apply:** do not render raw `healthScore` as a health metric. The Digital
Assets `/assets` Health column derives an honest **GSC health** client-side from
real GSC metrics (and shows Cloudflare threats-blocked), rendering `—` when a
site has no signal. Mirror the server `computePerfScore` weighting
(0.4 position / 0.3 CTR / 0.3 clicks-trend) if you recompute it elsewhere.

## `ctr7d` is a FRACTION, not a percentage
Despite the OpenAPI description saying "Click-through rate as a percentage",
the API returns `ctr7d` as the raw DB value — a **fraction** (e.g. `0.05` = 5%).
The route does `ctr7d: Number(w.ctr7d)` with no ×100.

**Why:** the OpenAPI text is misleading; `computePerfScore` multiplies `ctr * 1000`
(so 0.10 → 100), which only makes sense for a fraction.
**How to apply:** when displaying as a percent, multiply by 100; when feeding a
perf/health score, treat it as a fraction.
