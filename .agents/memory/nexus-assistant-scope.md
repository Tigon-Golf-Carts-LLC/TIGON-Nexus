---
name: NEXUS assistant scope
description: User-defined identity, entry points, and approval boundaries for the OpenJarvis integration
---

The assistant is named **NEXUS**, not Jarvis. It belongs inside TIGON Nexus,
with voice interaction, a login destination choice between assistant and
dashboard, and access throughout the authenticated system.

Business changes require the user's explicit approval before execution and
must respect their existing role.

**Why:** The user explicitly selected “Make changes with approval” rather than
read-only chat. This is not permission to expose OpenJarvis's unrestricted
shell/filesystem tools or let the model approve its own proposals.

**How to apply:** Keep the approval boundary server-side. Any future tool
must define its permissions, preview, stale-record behavior and audit trail.
Clearly disclose the supported subset of the uploaded desktop framework;
do not describe chat integration as full autonomous computer control.

Wake-name detection must run on-device, not by continuously sending ambient
microphone audio to a cloud transcription service.

**Why:** The user explicitly selected on-device detection for the name “Nexus.”

**How to apply:** Listening must be opt-in and visibly stoppable. Send a spoken
request to the AI service only after activation. Do not silently substitute
cloud listening if a local model or browser capability is unavailable.

Compare approval snapshots structurally, ignoring object key order.

**Why:** PostgreSQL JSONB reorders keys; string equality of serialized objects
incorrectly blocked unchanged records as stale during a real approval test.

**How to apply:** Preserve stale-value protection without relying on JSON
serialization order, and test a database-round-tripped snapshot.

NEXUS should offer a self-hosted default and optional paid Claude.
The user selected this project's server for local inference.

**Why:** The user wants to avoid per-message AI fees while retaining Claude,
and was told explicitly that Claude itself cannot be free.

**How to apply:** Never fall back silently to a paid provider. Require explicit
consent for each paid request, including retries. Distinguish local text costs
from voice charges and server hosting costs. Development hardware is not proof
that the published server has enough resources.
