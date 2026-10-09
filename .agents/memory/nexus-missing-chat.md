---
name: NEXUS missing-chat recovery
description: Distinguish conversation deletion from missing resources during chat operations
---
Do not infer that a NEXUS conversation was deleted from a send or action response's HTTP 404 alone. Confirm absence through the conversation detail endpoint before clearing selection or history.

**Why:** Preparing a proposal can fail because a referenced website, alert, or Google event disappeared while the conversation itself still exists. Treating that error as chat deletion misleads users and hides valid history.

**How to apply:** Keep ordinary failure handling when detail lookup succeeds or cannot confirm absence. Recovery must preserve unsent input and must never automatically replay a message, paid consent, or action in a new conversation.
