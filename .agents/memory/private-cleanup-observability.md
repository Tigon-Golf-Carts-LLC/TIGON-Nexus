---
name: Private cleanup observability
description: Privacy boundary for chat-retention cleanup diagnostics
---
Private chat cleanup diagnostics must not include raw database exceptions, even when the SQL only requests counts or identifiers.

**Why:** PostgreSQL failures can embed row contents in error details. Health visibility is intended to prove cleanup progress without creating another copy of private chats in logs.

**How to apply:** Persist only owner-scoped timestamps and fixed outcome codes; use fixed, content-free log messages for cleanup failures. A successful batch does not imply that the eligible backlog is empty.

Late cleanup failure/skip reporting must compare against the policy and health snapshot it observed, while successful deletion and health commit atomically under the owner lock.

**Why:** Failure reporting happens after rollback releases the advisory lock; another server can commit success or a policy change before that report reaches PostgreSQL. Timestamp comparisons must retain PostgreSQL microseconds, not round-trip through JavaScript Date.

**How to apply:** Keep exact timestamp snapshots as database text for conditional updates, and test independent workers with SQL barriers rather than relying on the process-local overlap guard.
