---
name: ErrorBoundary in command-center
description: Why the SPA white-screens on any page render error, and the standard mitigation.
---

The command-center React SPA originally had no ErrorBoundary anywhere. Any
uncaught render/lifecycle error in a routed page unmounts the entire tree, so
the user sees a blank page with no diagnostics — and the error is invisible to
server logs (it's client-side).

**Rule:** keep a route-level ErrorBoundary wrapping each protected page,
scoped INSIDE AppLayout (so a page crash is isolated and the shell/nav survive),
keyed on the current location so it resets on navigation.

**Why:** a reported "Share of Voice page is blank, nothing there" turned out to
be undiagnosable because there was no boundary — backend was 200 across the
board, data benign, every render path audited safe, yet a blank screen with no
console surface and e2e blocked (dev Clerk has no testing tokens). A boundary
converts a silent whole-app blank into a visible, debuggable error.

**How to apply:** when a single page "goes blank" in this app but others work
after a reload, suspect an uncaught render error in that page; the boundary now
surfaces the message. New protected routes inherit the boundary via
ProtectedRoute — don't bypass it.
