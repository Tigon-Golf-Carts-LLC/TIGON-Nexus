---
name: User provisioning (JIT)
description: How Clerk users become app users, and why a missing provision call locks people out
---

# User provisioning is JIT and must be triggered client-side

A Clerk-authenticated user is NOT an application user until a row exists in `usersTable`. The row is created lazily by `POST /api/me/provision` (cookie-auth via Clerk `getAuth`). Identity (email) is derived server-side from Clerk (`clerkClient.users.getUser`), enforces `@tigongolfcarts.com`; role = allowlist (see below) else first-user→admin else viewer. The request body only supplies non-privilege name/avatar fallbacks — never email/role.

`requireAuth` looks up the `usersTable` row and, when absent, returns **403 "Access denied. Please contact your administrator."** — the same message an unauthorized user sees. So an authenticated, allowed-domain user who was never provisioned is indistinguishable from a denied one and is locked out of the whole app AND MCP OAuth consent (`/api/oauth/authorize` is `requireAuth`-gated).

**Why:** `/me/provision` is a manual route, NOT in `openapi.yaml`, so there is no generated hook. Nothing called it automatically — provisioning depended on something invoking it. If no client code calls it, only manually-seeded users exist and every new team member hits the 403.

**How to apply:** Provisioning is now driven by `ProvisionProvider` (`command-center/src/lib/provision.tsx`) wrapping the route tree in `App.tsx`; it POSTs once per Clerk session and exposes status via `useProvisionStatus()`. The OAuth consent page gates its buttons on `status === "ready"`. If you see spurious "Access denied" for a valid signed-in user, suspect a missing/failed provision call before suspecting roles or domain checks.

# Admin role: allowlist > signup order; identity must come from Clerk, not the body

"First user → admin" is fragile: a stray/seed account (e.g. an auto-named test account) can grab the sole admin slot, leaving the real operator a viewer and locked out of every admin-only surface (Platform Credentials, User Management, etc.) with **403 "Admin access required"** (that message = `requireAdmin` failing AFTER `requireAuth` passed, i.e. authenticated but role≠admin).

Fix pattern: a **server-controlled allowlist** in the `ADMIN_EMAILS` env var (shared, comma-separated, case-insensitive). `/me/provision` upgrades an existing allowlisted user to admin (**upgrade-only, never downgrade**) and creates new allowlisted users as admin; "first user" stays as a fallback.

**Why:** Production DB is **read-only** to the agent (`executeSql({environment:"production"})` rejects writes), so role fixes in prod can't be done via SQL — they must be code/env-driven and applied by a **republish**, then take effect on the user's next sign-in (provision runs every session).

**Security (critical):** `/me/provision` must derive email from Clerk server-side (`clerkClient.users.getUser(userId)` → primary `emailAddresses`), NOT from `req.body`. The body is client-controlled; using it for the domain check or allowlist/role decision lets any logged-in user forge an allowlisted email and self-provision as admin. Body may still supply non-privilege fields (name/avatar) as a fallback to Clerk values.

# Clerk ID changes must re-link by email, not insert

If no `usersTable` row matches the session's Clerk ID, `/me/provision` must first look up by (Clerk-verified) email and re-link that row's `clerkId` instead of inserting. A raw insert violates `users_email_unique`, 500s, and the user is then 403-locked out of everything — the app looks like "all data disappeared."

**Why:** Clerk user IDs change when the Clerk instance changes or an account is recreated with the same email; the email is derived server-side from Clerk and domain-restricted, so re-linking by email is safe.

**How to apply:** Provision flow order: lookup by clerkId → lookup by email (re-link + upgrade-only role) → insert. Any lockout report of "everything is gone" on the deployed app: check prod logs for a provision 500 before suspecting data loss.
