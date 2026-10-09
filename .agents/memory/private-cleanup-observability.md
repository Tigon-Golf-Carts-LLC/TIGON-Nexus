---
name: Private cleanup observability
description: Privacy boundary for chat-retention cleanup diagnostics
---
Private chat cleanup diagnostics must not include raw database exceptions, even when the SQL only requests counts or identifiers.

**Why:** PostgreSQL failures can embed row contents in error details. Health visibility is intended to prove cleanup progress without creating another copy of private chats in logs.

**How to apply:** Persist only owner-scoped timestamps and fixed outcome codes; use fixed, content-free log messages for cleanup failures. A successful batch does not imply that the eligible backlog is empty.
