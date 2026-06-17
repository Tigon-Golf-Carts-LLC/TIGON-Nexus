---
name: Clerk sign-in UI customization (Replit-managed Clerk)
description: How to hide Clerk's dev-mode badge and add a branded footer; where the email-domain allowlist lives.
---

# Clerk sign-in UI customization

## "Development mode" badge
- The striped orange "Development mode" badge appears ONLY on Clerk **development** instances (dev/`pk_test` keys) and is auto-removed by Clerk in production. The preview/dev environment shows it.
- The badge **text** is rendered with emotion-hashed classes (e.g. `cl-internal-…`) — those hashes change between clerk-js versions, so do NOT target them.
- It sits inside the **stable** descriptor `.cl-footerItem` (inside `.cl-footer`). Hide it with `.cl-footerItem { display:none !important; }`.
- **Why:** clerk-js is CDN-loaded (not in node_modules), so you can't grep the running build. To find the real class, log the DOM ancestor chain of the element whose `textContent === "Development mode"` and read it from the browser console.
- **How to apply:** put Clerk `.cl-*` overrides **outside** any `@layer` block (Tailwind v4) or they get out-prioritized. `.cl-footerItem` also covers "Secured by Clerk"; `footerAction` (sign-up link) uses a different descriptor and stays visible.

## Branded footer link
- To add a custom footer (e.g. a company link) under `<SignIn>`, render it **outside** the `<SignIn>` component — wrap `<SignIn>` in your own card div and append the link below it. Clerk appearance `elements` cannot inject arbitrary footer content.

## Email-domain allowlist (sign-in restriction)
- Replit-managed Clerk has **no built-in email-domain allowlist** — it must be enforced **app-side**.
- App sign-in is gated server-side in `me.ts` `/me/provision` (403 if email doesn't end with the allowed domain). Frontend `provision.tsx` reacts to 403 by `signOut()` + a "restricted" banner.
- **Critical distinction:** the sign-in domain restriction is SEPARATE from the Connections OAuth system — any Gmail/Workspace account can still be linked as a data source. Do not add a sign-in domain gate to the Connections OAuth callback.
