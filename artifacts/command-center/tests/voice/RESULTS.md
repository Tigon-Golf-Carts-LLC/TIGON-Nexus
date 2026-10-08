# NEXUS real voice regression results

## Final runner verdict

The saved runner did **not** pass. After the earlier pending observation it
settled with an AggregateError after 787,855 ms; `runner-result.json` contains
the sanitized returned report. Several scenarios timed out waiting for readiness,
the pending-response case timed out, and its cleanup DELETE returned 401.
The browser context was released and capture/playback counts returned to zero.
The live scenario observations below remain valid, but are not a substitute for
a successful repeat-run regression. The task remains incomplete.

The transcript selector and pending-request ordering issues identified during
completion review are fixed. The next step is to execute the saved module in a
native ESM-capable Playwright process with a valid authenticated session for the
whole suite, rather than the browser notebook adapter used for this attempt.

## Run record

- Route: `/nexus/console`; authenticated with the Clerk test-claims helper and a unique test identity at the explicitly permitted `@tigongolfcarts.com` domain.
- Provisioning: normal `POST /api/me/provision` returned **201** for the two initial unique test sign-ins, and **200** on an already-provisioned follow-up reload; no auth code was changed.
- Fixture: `audio-fixture.js` installed with `context.addInitScript({ path })` before navigation. Checked-in `one-shot.wav`, `ambient.wav`, and `wake.wav` were fed as actual deterministic Web Audio destination streams. No Vosk, inference, response, or TTS was mocked; no paid provider was selected.
- Model: downloaded/extracted successfully; readiness was observed before feeding. Local model archive initialization took about 30 seconds in a fresh context (within the 120-second allowance).
- Screenshots after successful interactions are attached to the test report: one-shot reply/idle (`otj8ig`), wake reply/listening (`uku44b`), successful retry/idle (`7a8j9v`), and actual-playback hidden cleanup/idle (`cdkztd`).

## Observed results

| Scenario | Result / evidence |
| --- | --- |
| One-shot Vosk recognition and local reply/Piper | **Verified.** Actual Vosk transcript: `hello please say hello`; local reply: `Hello, how can I assist you today?`. The message POST body was `{"content":"hello please say hello","pagePath":"/nexus/console","provider":"local","confirmPaid":false}`. Both `/messages` and `/speech` returned **200**; `/speech` body text matched the NEXUS answer. Input peak **1.0**, output peak **1.0**. Observed states included `recording → thinking → speaking → idle`; final `liveTracks=0`, `openContexts=0`, `playing=0`. The local reply took about a minute on an earlier attempt; it was allowed to settle on this pass. |
| Wake and ignored ambient | **Verified.** `ambient.wav` duration was **1.686 s**; after the required additional 3 seconds status remained `LISTENING`, there was no transcript, and the message request log was empty. `wake.wav` duration was **2.945 s**. Actual Vosk transcript: `low please say hello`; NEXUS reply: `hello`. Exactly one local message POST used `provider:"local"` and `confirmPaid:false`, and `/messages` plus `/speech` returned **200**. Input peak **1.0**, output peak **1.0**; observed sequence includes `recording → thinking → speaking → listening`. Wake mode resumed listening after spoken reply. |
| Stop while active | **Verified in the earlier portion of this pass.** Stop while thinking returned to `IDLE` and released `liveTracks`, `openContexts`, and playback; no later message POST appeared. `liveWorkers` can remain above the initial baseline. The supplied fixture counts workers stopped only by `Worker.terminate()`; Vosk can stop via worker message (README limitation), so worker count alone does not establish a leak. |
| Hidden then visible while listening | **Verified in the earlier portion of this pass.** `hidden()` returned to idle with `liveTracks=0`, `openContexts=0`, `playing=0`; `visible()` did not restart listening. This emulates Page Visibility only, not OS backgrounding. |
| Two blocked plays and retry | **Verified.** With two autoplay rejections armed, the real one-shot request completed and `/speech` returned **200**. Initial automatic playback was blocked and the UI paused listening, released capture, and showed “Your browser requires a tap to play the reply. Listening is paused. Tap Play reply.” First Play reply retry remained blocked with the useful alert “Audio playback is still blocked. Check this site's sound permission, unmute the device, then tap Play reply again. No cloud voice is used.” The second retry entered `speaking`; real output RMS samples rose above **0.01** (peak **1.0**). It naturally completed to `idle`, removed Play reply, and released `liveTracks=0`, `openContexts=0`, `playing=0`. |
| Hide during actual playback | **Verified.** A real one-shot message and `/speech` response both returned **200**. Before feeding, a page listener was armed to call fixture `hidden()` on the first `speaking` event with output RMS >0.01. It fired at measured output RMS **0.0234**, after response/speech completion. The console moved to idle; after four more seconds it had not resumed listening or playback. Final `liveTracks=0`, `openContexts=0`, `playing=0`; `outputPeak=0.0234`. Emulated visibility was restored and status remained idle. |
| Navigation away during listening | **Verified in the earlier portion of this pass.** Navigated away via the dashboard link while capture was active; after unmount `liveTracks=0`, `openContexts=0`, `playing=0`. |

## Interpretation and limitations

The requested one-shot, wake, stop, tab-hidden cleanup and blocked-playback behaviors have observed evidence from the earlier live Playwright pass. The extra runner case hiding during a pending request and observing its later settlement was not completed by the saved-runner attempt described below; this is distinct from the verified hide-during-playback case.

### Saved-runner execution attempt

The exported `runNexusVoiceRegression` function was invoked using the persistent Playwright/Clerk harness. The notebook's native ESM loader is unavailable (`ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING`), so the saved module body was evaluated through a small adapter that supplied the notebook's existing Playwright/Clerk globals and equivalent built-in dependencies; the function itself and its scenario code were not manually replayed. The first invocation failed before scenarios because Clerk sign-in navigation exceeded the harness's 5-second default. The runner was minimally updated to use `domcontentloaded` with a 60-second explicit navigation timeout and a 60-second default navigation timeout.

The patched invocation remained pending for over ten minutes and did not return a report. API logs during that attempt showed normal `/api/me/provision` and speech-model requests, including model extraction and a ScriptProcessorNode in browser logs, but no `/messages` or `/speech` POSTs and no completed scenario results. Therefore this is **not a passing runner execution**; `runner-result.json` records an incomplete attempt, not a returned report. No runner-created message/conversation was observed to clean up. The initial navigation timeout record contained a sign-in ticket; it was immediately overwritten with a sanitized record, and the persisted result contains no sign-in URL, ticket, JWT, cookie, or email.

Local inference took tens of seconds on some turns (one earlier message POST completed after **61.119 s**), within the README's 240-second allowance; polling was kept to short browser actions. No paid provider was selected. The browser logged `net::ERR_ABORTED` for some speech-model fetches after successful model responses; this did not prevent real Vosk recognition or local Piper replies. `liveWorkers` sometimes remained above the fixture baseline after teardown. Inspection of vosk-browser confirms its terminate message frees the model and calls worker `self.close()`, which the main thread cannot observe. The fixture now separately counts `workerStopRequests`; neither count proves worker exit.

All conversations captured from this follow-up run's own message POSTs were deleted via the normal `DELETE /api/nexus/conversations/{id}` endpoint (HTTP **204** for both remaining captured records). A repeated DELETE for a record already deleted earlier returned **404**. The original pre-reset test conversation was retried through the normal DELETE endpoint using the current authenticated test session and returned **404**, so its deletion could not be confirmed in this session. No unrelated conversation was inspected or deleted.

## Repeat run

Use the existing Playwright harness that provides its normal `newBrowserContext` factory and `signInClerkUser` Clerk claims helper; do not add credentials, JWTs, cookies, or a prebuilt sign-in URL to the repository. From the repository root, import `runNexusVoiceRegression` from `artifacts/command-center/tests/voice/runner.mjs` and call:

```js
await runNexusVoiceRegression({
  newBrowserContext,
  signInClerkUser,
  baseURL: `https://${REPLIT_DEV_DOMAIN}`,
});
```

The runner generates a unique `@tigongolfcarts.com` test email and supplies the explicit first/last-name and email claims to Clerk, installs `audio-fixture.js` before sign-in navigation, reuses that authenticated context for fresh scenario pages, allows 120 seconds for model readiness and 240 seconds for local inference, records successful local message/speech responses, hides during actual output after RMS exceeds 0.01, restores visibility, and deletes only conversation IDs created by its own message POSTs through the normal endpoint. In a live browser-tool session, click, wait for recording, and feed within one action; then poll in 5–10 second actions rather than waiting longer than 10 seconds in any action.
