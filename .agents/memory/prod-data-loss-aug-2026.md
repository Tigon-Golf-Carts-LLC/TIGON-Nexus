---
name: Prod DB replaced by dev copy (Aug 2026)
description: Production database was re-provisioned from a stale dev snapshot around a republish; how it was diagnosed and what recovery looks like.
---

# Production DB replaced by dev copy — Aug 3–4, 2026

**What happened:** The live site "lost" all connections and recent data. Diagnosis showed prod DB contents were byte-identical to dev (matching microsecond timestamps in `audit_logs`) up to ~Aug 3 21:00, then diverged — i.e. prod was freshly provisioned from a dev snapshot around a republish. Dev held a July-2-era copy with `connections`/`platform_credentials` empty (real OAuth tokens only ever lived in prod), so prod lost Google OAuth connections and ~1 month of real GSC metrics.

**Why it looked like an app bug:** the server was up, auth worked, `websites` still had 235 rows; but scheduled jobs reported "completed" while doing zero work ("Tracked 0 site(s)", GSC scanning 0 connections).

**How to diagnose this class of issue fast:**
- Compare dev vs prod row counts AND `audit_logs` timestamps at microsecond precision — identical rows prove a copy, not coincidence.
- `MAX(date)` on metrics tables shows when real ingestion stopped.
- `fetchDeploymentLogs` returning "no logs found" hints the deployment was recently recreated.

**Recovery:** Replit supports point-in-time restore of the production database from the Database tool settings (per docs). App-level pg_dump backups were stale (June) and stored on workspace disk — not a real safety net (follow-up tasks filed).

**Second-order lockout:** the live site uses a PRODUCTION Clerk instance (pk_live in the deployed bundle) while dev uses a test instance — Clerk user ids differ per instance. A dev-copied `users` table therefore has stale `clerk_id`s; JIT provisioning's insert hits `users_email_unique` and every API call 403s → all pages render as empty lists (queries default to `[]` with no error UI). Fix: provisioning re-links an existing row by Clerk-verified primary email (verification status must be "verified"; audit-logged as `user.clerk_id_relinked`).

**Rule:** OAuth tokens/credentials exist only in prod; anything that reprovisions or overwrites the prod DB destroys them and users must reconnect. Never assume dev DB is a usable stand-in for prod data.
