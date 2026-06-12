---
name: Auth provisioning model
description: How Command Center users get into the app DB, and why new Clerk users see 403/empty data until provisioned.
---

# User provisioning is webhook-driven, not auto-called by the frontend

`requireAuth` (api-server middleware) returns **403** when a request carries a valid
Clerk session but there is no matching row in `usersTable` (matched by `clerkId`).
A signed-in Clerk user therefore sees empty data / 403s on every protected endpoint
until a `usersTable` row exists.

The row is created by `POST /api/me/provision`, which:
- reads the Clerk session from the cookie (`getAuth(req)`), but
- requires `{ email }` in the **request body** (the Clerk dev session does not expose
  the email claim server-side), and
- gates on `@tigongolfcarts.com`, making the first-ever user `admin` and everyone else `viewer`.

The frontend does **not** auto-call provision anywhere — it is expected to be triggered
by a Clerk webhook in production. This endpoint is also not in the OpenAPI spec, so there
is no generated client hook for it.

**Why this matters:** if you debug "app shows no data / 403 for a brand-new user," the
cause is almost always a missing provision step, not a broken query or auth bug.

**How to apply (testing):** in `runTest` with `testClerkAuth: true`, after `[Clerk Auth]`
sign-in you must provision the user yourself, e.g. a `[Browser]` step that does
`fetch('/api/me/provision', {method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email, name })})`
using the **same email** you signed in with. Without it the dashboard/fleet/discoveries stay empty.
