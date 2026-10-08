---
name: Speech quota policy
description: Conservative ElevenLabs quota accounting and privacy boundaries
---
Count all reserved ElevenLabs attempts against an account-wide UTC calendar-month character quota, including failures and unknown outcomes. Default paid speech to disabled until an administrator sets a limit. Keep per-generation consent.

**Why:** A transport failure or process crash does not prove the provider did not charge. Releasing these reservations would allow retries to bypass the intended spending control. This is a requested-character safety limit, not provider credits or a dollar budget.

**How to apply:** Never refund reservations automatically based only on an error. Do not store reply text in usage records or convert character counts into invented costs. Treat any future reconciliation as a separate evidence-backed operation.

Keep near-limit warnings as current-state guidance rather than generating notification records on each usage read.

**Why:** Polling, multiple administrators, quota edits, and month rollover should not create repeated alerts or leave an obsolete warning in an inbox. Any future push/email warning needs separate durable delivery and deduplication semantics.
