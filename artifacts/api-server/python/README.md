# NEXUS / OpenJarvis runtime

NEXUS imports the unmodified `SimpleAgent` from the supplied
`attached_assets/OpenJarvis-main_1791383714289.zip` archive. The archive contains
the upstream Apache-2.0 license and source. Keep it available at runtime.

This is a hosted integration, not the upstream desktop installer or its complete
autonomous tool suite. The existing Express API and React frontend provide
Clerk authentication, per-user conversations and explicit approval controls.
The Python adapter has no provider/database secrets and exposes no executable
tools. Node bridges the OpenJarvis engine to Replit-managed OpenAI inference.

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

Voice uses 24kHz PCM WAV (up to 30 seconds), OpenAI `gpt-audio`, and native
browser playback. Audio is processed by the AI provider and is not stored by
NEXUS. Reply transcripts persist in the private conversation. Voice is
read-only; request changes in text to produce explicit approval cards.
