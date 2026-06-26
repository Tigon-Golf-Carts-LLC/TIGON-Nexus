---
name: Twilio Call Analytics
description: Real Twilio call analytics tied to digital assets — proxy-only architecture, graceful degradation, spend gating.
---

# Twilio Call Analytics

Real call analytics tied to digital assets (`websites` table) by an E.164 `twilioPhoneNumber` column. Additive only; lives alongside the existing **simulated** CallRail `CallConversionsCard` — the two are independent, never merge them.

**Proxy-only rule:** all Twilio calls go through the Replit Twilio integration via `@replit/connectors-sdk` (`ReplitConnectors().proxy(...)`). Do NOT use raw account SID/auth-token creds and do NOT use the official `twilio` npm SDK.
**Why:** the connection is Replit-managed; raw creds aren't available and the official SDK was explicitly disallowed.
**How to apply:** if adding Twilio surface area, extend the service lib over the proxy; never `pnpm add twilio`.

**Graceful degradation:** analytics endpoints return `{ available:false, message:"…temporarily unavailable" }` on Twilio errors rather than throwing; the call-report degrades per-row to null counts and account totals separately. Never fabricate call numbers.

**Spend gating:** buying a number costs real money — admin-only route + explicit client-side confirm (AlertDialog) before the purchase mutation. Number set/clear is admin/analyst. ~5-min in-memory cache on analytics/usage.
