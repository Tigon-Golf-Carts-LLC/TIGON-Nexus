---
name: AI insights cost control & authz
description: How live-Claude spend is constrained in the AI Insights engine, and which actions are admin-gated.
---

# AI Insights cost control & authz

The AI Insights engine makes live Anthropic Claude calls, which cost real money (billed to Replit credits via the managed integration). Spend is constrained on multiple layers:

- **6h cache**: non-force `generateInsights` returns the most recent run's insights if one exists within `CACHE_HOURS`, so repeated viewing never re-calls the LLM.
- **In-flight locks**: `generateInsights` serializes per `scope:websiteId`; `generateDigest` has a single global flag. A concurrent duplicate throws `GenerationInProgressError` → routes return HTTP 409. Prevents stampedes.
- **Admin-gated spend paths**: forcing a fresh generation (`force: true`, the "Refresh" button) and digest generation are admin-only. Non-force "Analyze" (cache-respecting) is open to all authenticated users. UI hides the force/digest buttons for non-admins via `useGetMe().role === "admin"`; server enforces independently.

**Why:** architect review flagged that any authenticated viewer could trigger unbounded live LLM spend. Cache + locks + admin gate close that.

**How to apply:** any new endpoint that triggers a live Claude call must respect the cache, acquire an in-flight lock, and gate uncached/forced spend behind `requireAdmin` (or the inline `req.userRole !== "admin"` check). Map `GenerationInProgressError` to 409.

## Results delta semantics
All deltas returned by `/ai/results` are improvement-oriented: **positive = better**. Average position is inverted server-side (`baseline - current`) because a lower rank number is an improvement. Frontend renders position as a plain number (decimals), not a percentage; CTR is a percentage.
