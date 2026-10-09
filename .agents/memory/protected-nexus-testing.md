---
name: Protected NEXUS testing
description: Development-only corporate Clerk test identity without an access bypass
---
Use the supported testing-agent Clerk login with an explicit unique synthetic
corporate email override in the development tenant only. Require real provision
and `/me` responses confirming viewer access; do not mock authentication.

**Why:** The default test identity fails the corporate domain rule. The supported
override was verified to populate the real Clerk identity accepted by the
server-side verified-primary-email check, so no production access exception is
needed.

**How to apply:** Follow `docs/nexus-browser-checks.md`. Never provision synthetic
corporate users in production or an empty application database (first-user admin
bootstrap). Intercept all NEXUS calls to avoid paid operations and real chat
changes while testing recovery.
