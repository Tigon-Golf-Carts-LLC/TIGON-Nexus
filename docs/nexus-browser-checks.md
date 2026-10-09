# Protected NEXUS browser checks

## Development-only identity and provisioning

Use the Replit testing agent's supported programmatic **Clerk Auth** login.
Explicitly request login-claim overrides with a unique synthetic identity:
`nexus-browser-<random suffix>@tigongolfcarts.com`, first name `Browser`,
last name `Check`.

Run this process **only in the workspace preview and development Clerk tenant**.
Never create these identities in the production tenant, use production keys,
copy production users, or grant the test user administrator access. Confirm the
workspace is using the development Clerk instance before login. If that cannot
be confirmed, stop. This process does not require a password, a new secret, an
authentication bypass, an email allowlist exception, or changed production code.

Let `ProvisionProvider` perform the real `POST /api/me/provision`. Do not mock
this endpoint or `/api/me`. The server obtains the actual primary email from
Clerk, checks its verification status and corporate domain, and provisions the
application user. A browser-only claim or a corporate email in the POST body is
not sufficient. If provision is rejected, stop rather than intercepting success.
The provision endpoint expects a JSON object (for a manual check use
`{"name":"Browser Check"}`), not a bodyless POST.

Check that provision returns 200/201 and `GET /api/me` returns the synthetic
identity with role `viewer`. Do not put the identity in `ADMIN_EMAILS`. Do not
run against an empty database: the existing first-user rule grants admin, which
is not the intended test role. Do not elevate a viewer merely to render a test
proposal; use intercepted NEXUS status and proposal fixtures instead.

## No-spend recovery verification

Before opening either `/nexus` or `/nexus/console`, install a broad browser
interceptor for **all** `/api/nexus` requests, including query strings. Verify
that interception works. Return explicit fixture responses for known requests
and reject unexpected requests, especially messages, actions and voice calls.
Keep authentication and provisioning real. This verifies UI recovery, not
backend deletion or billing behavior.

Fixture examples and response shapes are in
`artifacts/command-center/src/components/nexus/NexusChat.test.tsx`.
Use isolated fixture IDs and the signed-in user's
`nexus_active_conversation:<Clerk user id>` localStorage key. Do not reuse or
delete actual user chats.

On `/nexus` (text chat):

1. Load a fixture conversation containing old messages and a pending proposal.
   Type a draft, change the intercepted detail response to 404, and trigger a
   real focus/visibility refetch without reloading the page and losing the draft.
2. Confirm the deleted-chat notice, removal of the stored selection and stale
   history/actions, preserved draft, and disabled Send.
3. Click **Start a new chat**. Confirm the draft remains and no POST occurs.
4. Explicitly send the draft. Intercept creation and sending; confirm exactly
   one send to the newly created ID, no send to the old ID, and no action replay.
5. Test a message-send 404 with detail 404: restore submitted text and remove
   stale retry controls. Conversely, a send 404 with detail 200 must retain
   history and show the ordinary retry/error state, not a deletion notice.
6. Where testing paid consent, never approve spending: open the dialog, make
   the old conversation disappear, then verify the dialog closes and the draft
   survives with zero paid requests.

On `/nexus/console` (voice-only, no text composer or stored chat selection):

1. Use the checked-in `artifacts/command-center/tests/voice/one-shot.wav`
   microphone fixture with real local recognition. Feed it only after Vosk is
   ready. Allow read-only recognition-model downloads; continue intercepting
   conversation mutations and prevent all paid speech/inference. Disable spoken
   replies for this recovery test.
2. Intercept creation with a fixture ID, then return 404 from its message POST
   and confirming detail GET. Verify the deletion notice, stopped capture,
   hidden voice controls and no old reply/replay.
3. Click **Start a new chat**. Verify Standby with no POST or automatic listening.
4. Explicitly activate and speak again. Verify a new fixture conversation ID
   receives one message, without replaying the failed turn to the old ID.

Record request counts and screenshots. Sign out the synthetic session afterward.
All NEXUS state should be intercepted, so there are no real chats to clean up.
The test identity's development application row may remain; it is not a
production account.

## Verification record — 2026-10-09

The supported corporate identity override succeeded with real Clerk-backed
provisioning (201 initially, then 200) and a real `/api/me` viewer response.
No authentication or domain-access code was changed.

The `/nexus` browser check passed detail-404 recovery, draft retention, cleared
history/proposal/selection, zero-POST new-chat reset, and explicit new-chat send.
It also passed send-404/detail-200 handling: history and selection stayed intact
with the normal error and retry controls. No paid calls or business mutations
were made.

The `/nexus/console` browser check used real Vosk recognition of the checked-in
audio fixture with spoken replies disabled. Message/detail 404s stopped capture
and showed recovery; resource counters confirmed zero live microphone tracks,
open audio contexts or playback. Reset made zero POSTs; explicitly speaking
again created a new fixture ID with exactly one send, no old-ID replay, no action
calls and no speech POSTs. The synthetic session was signed out and `/api/me`
returned 401.

The browser found stale transcript/error state after the console reset. The
reset now remounts the voice session, including when the failed first turn never
assigned a parent conversation ID. A focused component regression verifies
child cleanup, removal of stale transcript/error and no network call on reset.
The fix was verified with the focused tests, not a second browser run.

Validation: `pnpm --filter @workspace/command-center exec vitest run
src/pages/NexusConsole.test.tsx src/components/nexus/NexusChat.test.tsx` passed
all nine tests. An initial command using `test --` unintentionally ran the full
suite and reported unrelated dock/export/GEO failures plus a chat test that
passed in the focused run; it is not a clean full-suite result.
