---
name: NEXUS assistant scope
description: User-defined identity, entry points, and approval boundaries for the OpenJarvis integration
---

The assistant is named **NEXUS**, not Jarvis. It belongs inside TIGON Nexus,
with voice interaction, a login destination choice between assistant and
dashboard, and access throughout the authenticated system.

KAT/Odysseus-inspired features must be independently implemented, without
copying its AGPL code. The user subsequently expanded the scope beyond voice
controls to “ALL TOOLS AS POSSIBLE.”

**Why:** The user selected independent implementation after the licensing
tradeoff was explained, then explicitly requested wider tool coverage.

**How to apply:** Expand useful NEXUS capabilities rather than replacing TIGON.
Preserve assets, authentication, approvals and paid-speech controls. Distinguish
program-launch links from executable assistant tools, and do not represent
unconfigured services or hardware-dependent engines as installed.

Use a top-header NEXUS button that navigates directly to /nexus/console,
not a floating right-side launcher or a side-panel trigger.
The main sidebar's “NEXUS Assistant” entry must also open /nexus/console,
not the OpenClaw interface.

**Why:** The user explicitly requested removing the floating control and
putting its entry point in the header instead, then explicitly specified
/nexus/console as its destination. They reiterated that the main sidebar
assistant entry must open the voice console, with OpenClaw settings accessed
separately from the console's right-side menu.

**How to apply:** Keep assistant access available without covering page content.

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

The user approved a moving, cyan command-console design named NEXUS, inspired
by their Jarvis reference, with a mobile version.

**Why:** The assistant should provide a visible voice interaction surface,
not just a plain chat box. Mobile currently means responsive web.

**How to apply:** Tie animation to actual listening, processing and playback
states. Never fill the reference's panels with invented metrics or agents.
Microphone access is opt-in and stops when the view closes or tab is hidden.

The user chose BOTH the existing NEXUS assistant and the full OpenClaw
interface on a dedicated page opened from the animated orb.

The dedicated /nexus/console is now requested to show only the centered,
voice-reactive NEXUS GUI, with spoken-reply controls in Settings.
Retain OpenClaw separately rather than using its multi-panel UI on that page.

**Why:** The user explicitly corrected the earlier OpenClaw-primary layout:
the console should focus on the GUI reacting while hearing and speaking.

**How to apply:** Keep microphone activation opt-in, animate actual input and
output audio, and make spoken replies configurable from Settings. The user
also explicitly requested tapping the console orb to start a voice command;
keep that direct activation alongside the labeled voice controls.

Place the OpenClaw shortcut in the console's right-side navigation, not the
OpenClaw page's top header.

**Why:** The user explicitly requested moving that control to the right sidebar
of the NEXUS console.

**How to apply:** Preserve the centered voice interface and keep sidebar
navigation from covering it on small screens.

Do not treat successful audio-element playback as proof of audible output.

**Why:** A media element routed into a suspended Web Audio context can advance
without sound. Previous browser checks also could not inspect off-DOM players.

**How to apply:** Unlock audio during the initial gesture, avoid suspended
visualizer routing, and keep a native test player available. Check waveform
amplitude and playback progress separately from physical speaker audibility.

**Why:** They explicitly want both engines, not a replacement of the working
assistant or a visual-only imitation of OpenClaw.

**How to apply:** Keep engines isolated behind authentication and retain
Back to full dashboard navigation. Do not mark OpenClaw ready until its
backend, interface, and permission boundaries actually work.

Build full OpenClaw in isolation from the running TIGON app.

**Why:** Its runtime compilation consumed about 9 GB by itself on the shared
16 GB workspace and interrupted development services. Temporary-directory
installation also hit a disk quota even though the workspace disk had space.

**How to apply:** Prefer a matching precompiled release, or use a separate build
environment with verified resource headroom—not another blind retry alongside
the live development services. Require a
completed-build gate before starting the gateway. Do not treat a compiled UI
or a status placeholder as a verified, working full OpenClaw installation.

Treat the embedded-engine greeting and native OpenClaw UI chat as different
performance checks.

**Why:** A local embedded greeting completed in seconds while the paired UI
turn timed out. The paired UI later completed with the local OpenAI-compatible
adapter and larger, separate provider/agent time budgets, but took minutes.

**How to apply:** Keep local-only routing explicit; never compensate for slow
local replies by silently using a paid model. Verify changed chat behavior in
a fresh session because old sessions can retain provider overrides. Do not
advertise instant responses on this CPU-only host.

Offer voice controls directly on /nexus, including volume, testing, local
voice selection, and optional ElevenLabs voices/models.

**Why:** The user explicitly requested these controls there and connected
ElevenLabs, while earlier emphasizing avoidance of automatic API charges.

**How to apply:** Keep local speech the default. Require confirmation for
each ElevenLabs synthesis, disclose that reply text leaves the server, and
never silently retry or fall back to paid speech. Voice settings govern the
NEXUS voice assistant, not the separate OpenClaw engine configuration.

Paid workflow approval covers the target and all applicable skill dependencies,
not just the name of a GEO mode. Freeze that approved scope for dispatch.

**Why:** An administrator can change section assignments while a proposal awaits
approval. Silently adding a hosted script would change both execution privileges
and paid usage without informed consent.

**How to apply:** Require a fresh proposal after dependency changes. Never replay
an uncertain paid workflow automatically after a restart. Distinguish workflow
replays from provider SDK retries when describing costs and retry behavior.

After an automatic structural merge, verify all assistant route registrations
and conversation SQL, including files not listed as conflicts.

**Why:** Similar async request handlers can be combined incorrectly: a workflow
handler was lost and its statements were inserted into unrelated chat routes.

**How to apply:** Run endpoint-level tests and type checks on the merged tree;
preserve incoming voice controls as well as the new assistant actions.
