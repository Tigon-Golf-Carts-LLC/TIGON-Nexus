---
name: Personal NEXUS Google access
description: User-required distinction between personal mail/calendar authorization and shared TIGON data-source connections.
---

Each NEXUS user must be able to manage their own Google email/calendar connection under Settings. Personal mail and calendar authorization must remain separate from TIGON's organization-wide data-source connections, including for administrators.

**Why:** The user explicitly clarified that every NEXUS user needs their own Google integration settings. A Gmail connector authorized for this Replit project is not consent from each TIGON user and must not be exposed as a shared mailbox.

**How to apply:** Preserve the existing TIGON sign-in system and organization data-source model. Reuse an app OAuth client if appropriate, but require individual Google consent and private ownership for mail/calendar tokens, settings, search results, and approvals. Never use a project connector as a fallback when personal authorization is absent.

Uncertain email or calendar writes must not be retried automatically.

**Why:** An external send may succeed even when its response is lost. Database rollback cannot undo that external side effect.

**How to apply:** Persist a non-retryable claim before the provider write, preserve unknown outcomes, and tell the user to check Google before creating another request.

Deleting local proposal content must not erase evidence of an uncertain or completed external action, including during disconnect.

**Why:** Google sends and event changes cannot be rolled back by deleting local data. Users need the unknown-outcome warning after text removal, not a misleading empty history.

**How to apply:** Separate content erasure from execution status retention. Coordinate erasure with the same owner lock as approval. Keep retention opt-in for existing users; explain that proposal cleanup does not erase chat copies or pre-existing backups.

Chat retention requires its own consent; enabling Google proposal retention must never enable chat deletion.

**Why:** Chats contain more than Google proposals. The user explicitly requested separate per-user confirmation, while execution tombstones must survive removal of chat copies.

**How to apply:** Keep chat retention independent of Google connection status and proposal settings. Preserve the Google execution ledger regardless of conversation deletion. Age whole chats from their last update, not their oldest message, so active conversations are not partially erased.

Private assistant content must not be copied into plaintext metadata such as automatically generated conversation titles.

**Why:** Encrypting message bodies does not protect recipient addresses, subjects, or search terms if a title is derived from the same first message. Generic titles intentionally trade convenience for privacy.

**How to apply:** Keep automatic titles generic on both client and server. If richer titles are introduced later, treat them as private content too rather than assuming message encryption covers them.
