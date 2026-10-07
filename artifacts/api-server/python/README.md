# NEXUS / OpenJarvis runtime

NEXUS imports the unmodified `SimpleAgent` from the supplied
`attached_assets/OpenJarvis-main_1791383714289.zip` archive. The archive contains
the upstream Apache-2.0 license and source. Keep it available at runtime.

This is a hosted integration, not the upstream desktop installer or its complete
autonomous tool suite. The existing Express API and React frontend provide
Clerk authentication, per-user conversations and explicit approval controls.
The Python adapter has no provider/database secrets and exposes no executable
tools. Node bridges the OpenJarvis engine to Replit-managed OpenAI inference.

## Inference modes

Local text now defaults to Qwen 2.5 1.5B through Ollama, bound to loopback only.
The API starts Ollama and downloads the model if absent. The first download is
approximately 1 GB. A missing binary, model or insufficient resources yields
an unavailable/error state, never a paid fallback. Local text is read-only
and receives a smaller snapshot than Claude.

Claude Sonnet is optional for text, through Replit's managed Anthropic service,
and each request must include explicit paid confirmation. The visible voice UI
now uses local Vosk recognition and Piper playback; see VOICE.md. The legacy
paid audio endpoint remains gated by explicit confirmation but is not used by
the local voice interface.

The development workspace had 16 GB RAM / 8 CPU cores and no GPU. This is NOT a
guarantee about production capacity. Before publishing, verify the deployment's
CPU/RAM, Python dependencies, Ollama binary and cold-start/model storage behavior.
Do not describe the hosted app as entirely free; compute still costs money.

Python 3.11 and the root `pyproject.toml` dependencies must be installed in the
runtime. Check availability without AI charges:

```
python artifacts/api-server/python/nexus_runner.py --check
```

The database additions are in `scripts/migrations/nexus-conversations.sql` and
the Drizzle schema. Apply through the normal database release process; never
replace production with a development database snapshot.

Text can propose website strategy-note replacements and alert resolutions.
Only an authenticated analyst/admin who owns the conversation can approve.
Approvals expire after 15 minutes, reject stale target values, and commit the
business change, audit log and proposal status in one database transaction.
No generic shell, filesystem, SQL, deletion, publishing or integration access
is exposed to the model.

The legacy paid audio endpoint accepts 24kHz PCM WAV (up to 30 seconds) and
requires explicit paid approval; it is no longer used by the visible voice UI.
The current local voice pipeline is documented in VOICE.md. Reply transcripts
persist in private conversations; audio is not stored. Voice is read-only;
request changes in text to produce explicit approval cards.
