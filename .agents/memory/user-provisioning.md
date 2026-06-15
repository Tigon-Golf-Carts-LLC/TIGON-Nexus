---
name: User provisioning (JIT)
description: How Clerk users become app users, and why a missing provision call locks people out
---

# User provisioning is JIT and must be triggered client-side

A Clerk-authenticated user is NOT an application user until a row exists in `usersTable`. The row is created lazily by `POST /api/me/provision` (cookie-auth via Clerk `getAuth`, body `{email, name?, avatarUrl?}`, enforces `@tigongolfcarts.com`, first user → admin else viewer).

`requireAuth` looks up the `usersTable` row and, when absent, returns **403 "Access denied. Please contact your administrator."** — the same message an unauthorized user sees. So an authenticated, allowed-domain user who was never provisioned is indistinguishable from a denied one and is locked out of the whole app AND MCP OAuth consent (`/api/oauth/authorize` is `requireAuth`-gated).

**Why:** `/me/provision` is a manual route, NOT in `openapi.yaml`, so there is no generated hook. Nothing called it automatically — provisioning depended on something invoking it. If no client code calls it, only manually-seeded users exist and every new team member hits the 403.

**How to apply:** Provisioning is now driven by `ProvisionProvider` (`command-center/src/lib/provision.tsx`) wrapping the route tree in `App.tsx`; it POSTs once per Clerk session and exposes status via `useProvisionStatus()`. The OAuth consent page gates its buttons on `status === "ready"`. If you see spurious "Access denied" for a valid signed-in user, suspect a missing/failed provision call before suspecting roles or domain checks.
