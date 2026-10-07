---
name: GEO and Skills product scope
description: User requirements for the GEO toolkit and executable skill management in TIGON Nexus.
---

Integrate the uploaded GEO toolkit into TIGON Nexus, not a separate product. GEO Tool belongs under Main and must be accessible for individual assets and websites. Skills must support adding/deleting files and viewing/changing their program and section assignments.

The user explicitly selected instruction files AND executable scripts, with the comment "all".

External-site GEO scans must work without enrolling the target in the Nexus asset portfolio. Keep existing portfolio assets and original functions intact when extending GEO.

**Why:** The user explicitly requested scanning any website next to the portfolio selector, while preserving all existing assets.

The user chose Claude, ChatGPT/OpenAI, and Gemini rather than E2B. Keep hosted script execution separate from text generation: Claude's hosted sandbox has no internet and only its installed runtimes/libraries. Network-dependent upstream utilities cannot be treated as fully installed or successfully executed merely because their source is imported.

**Why:** The uploaded toolkit was designed for Claude Code with local Python utilities, not a web-server runtime; direct installation would not reproduce those capabilities safely.

After merging concurrent GEO changes, verify each CRUD route's actual database operation, not only compilation.

**Why:** A merge replaced both upload and edit operations with delete-style updates while leaving valid TypeScript; another moved run-scoped work to module scope and prevented API startup.

**How to apply:** Check upload creates, edit preserves visibility, delete affects only the selected file, and completed reports remain completed.

**Why:** An instruction-only library would not meet the requested product scope.

**How to apply:** Separate uploaded script execution from the credential-bearing application server. Treat file assignment as functional configuration, not merely display labels. Do not claim full installation when execution dependencies remain unconfigured.

Adapt network utilities using bounded public-site snapshots and unchanged upstream
sources in the hosted sandbox, not by granting scripts access to the application
server or its credentials. A snapshot miss means unavailable evidence, not a
missing page or missing brand presence.

**Why:** The local toolkit assumes internet access and relative dependencies that
the hosted runtime cannot supply; faking successful fetches would produce false
SEO findings.

**How to apply:** Preserve source/license, package relative dependencies, distinguish
snapshot-adapted from unsupported utilities, and require actual downloadable output
files before calling an adapted utility run successful.

GEO citation evidence must be engine-specific. A Google AI Overview citation cannot stand in for ChatGPT, Perplexity, Gemini, or Copilot; a model writing the report does not mean its consumer search product was tested.

**Why:** The toolkit combines platform-readiness recommendations and citation research, which can otherwise make a live page analysis look like measured AI visibility.

**How to apply:** Keep unconnected engines explicitly unavailable. Brand search snippets are discovery leads, not verified official accounts, sentiment, audience size, or grounds for a composite authority score.

Agency branding should be integrated through explicit generator inputs, not global
text substitutions over toolkit output or edits to upstream sources.

**Why:** The requested white-label work preserves upstream defaults/source. A config
loader returning brand values is not evidence that every upstream generator applies them.

**How to apply:** Describe the loader's scope honestly; adding branding to other
generators requires a separate integration that preserves original sources and licenses.
