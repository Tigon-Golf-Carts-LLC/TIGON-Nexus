# Isolated OpenClaw build

## Preferred: precompiled matching release

Run `bash scripts/install-openclaw-release.sh`. It installs the compiled
`openclaw@2026.9.8` distribution, matching the supplied source version,
without replacing TIGON's toolchain or running dependency lifecycle scripts.
The server uses this release, not the incomplete source build.
The release's backend and control UI must both exist before its readiness
marker is written. Gateway startup uses isolated Node 24.16.0.

## Source build (requires a separate build environment)

The supplied archive is kept intact. Run `bash scripts/setup-openclaw.sh`
only on a machine with sufficient build headroom; it extracts and builds
the source in `.cache/openclaw-source`, not in TIGON's dependency workspace.
Node 24.16.0 and pnpm 12.5.1 are scoped to this build. Install scripts are not
automatically executed. OpenClaw's runtime build profile omits SDK declarations.

The attempted full build spent minutes on declarations. The runtime build
subsequently consumed approximately 9 GB itself on the shared 16 GB workspace,
interrupting development services; it was stopped and the main app restored.
Do not blindly retry in the shared running workspace.

Only a successful backend AND UI installation writes the release's
`.nexus-ready` marker. The API must not start partially built code.
Build output is ignored cache, not a deployed
artifact. Persistence/provisioning on a published host needs separate verification.

For changes to the gateway/proxy integration, always validate the configuration,
prove
Clerk admin enforcement on HTTP and WebSocket, verify gateway pairing and
same-origin embedding, confirm model operation, and test denied tool execution.
The original NEXUS engine and approval flow remain the working default.
OpenClaw's UI is administrator-only. Gateway scopes are capped at read/write;
system administration, approvals, pairing administration, and executable
agent tools are not granted. Do not describe these restricted functions
as enabled. No TIGON provider or database credentials are passed to OpenClaw.

The authenticated browser check verified viewer denial, administrator access,
the real iframe and WebSocket connection, anonymous 401, and mobile layout.
Native Ollama transport and a 90-second agent timeout failed the full UI turn.
The local OpenAI-compatible adapter, 16,384 context window, 180-second provider
timeout and 210-second agent budget completed a greeting through the actual
paired browser in a fresh session. It took roughly a few minutes; do not claim
instant responses or universal model reliability. No paid provider was used.
An isolated embedded-engine check also completed without the browser.
A device-less
WebSocket probe does not receive write scope and cannot substitute for the
paired browser when verifying chat.

The runtime retains saved UI configuration and replaces only an untouched
factory identity with the curated NEXUS profile. Factory files are backed up;
customized identities are not overwritten. Native appearance options live in
the profile menu. Existing failed sessions can retain their old provider;
choose NEXUS local under Nexus Local models in a fresh session after migration.
