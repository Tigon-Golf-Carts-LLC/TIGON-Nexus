# NEXUS real-audio browser regression

These checked-in PCM WAVs are fixed local Piper/LJSpeech output; no recording of a
person, paid API or network speech service is involved. Regenerate explicitly with
`bash artifacts/command-center/tests/voice/generate-fixtures.sh` from the repo root.
Normal test runs reuse the bytes, not synthesis. The existing local voice setup
must have installed Piper and the model to regenerate.

Install `audio-fixture.js` using Playwright `context.addInitScript({path})` **before
navigation**, sign in through the normal test Clerk session, and open
`/nexus/console`. Enable spoken replies (default on). This file is outside src and
public; no production test mode, auth bypass or fake recognition is installed.

Load WAVs in the test runner and pass their base64 via
`page.evaluate(b64 => window.__voiceFixture.feed(b64), base64)`.
Wait for the exact `role=status` text `recording` or `listening` BEFORE feeding.
The input is a real Web Audio MediaStream, including silence after each clip.
Do not mock Vosk events, message responses, speech responses or output analysers.
Allow 120 seconds for model loading and up to 240 seconds for local inference.

Required scenarios (fresh page/fixture for each, reuse authenticated context):

1. **One-shot:** click Speak now; feed one-shot.wav. Assert You contains
   "hello", one messages POST uses `provider: "local", confirmPaid: false`,
   a nonempty NEXUS answer appears, `/speech` succeeds, inputPeak and outputPeak
   from `snapshot()` are >0.01, then status returns idle and resources close.
2. **Wake:** click Listen for “Nexus”; feed ambient.wav. Wait until its duration
   plus 3 seconds: status stays listening and no message POST occurs. Feed
   wake.wav; assert recording → thinking → speaking → listening, one local
   message only, nonempty reply and nonzero output RMS. Stop.
3. **Stop:** while recording with liveTracks >0, click Stop voice; assert idle,
   zero liveTracks/openContexts/playing and no later message POST.
   Assert workerStopRequests increases: Vosk terminates via a message and calls
   self.close(), not Worker.terminate(). liveWorkers cannot measure self-close.
4. **Hidden:** while listening, call `hidden()`; assert the same cleanup and
   no later message POST. Call `visible()`; it must not restart listening.
   This explicitly emulates Page Visibility, not actual OS backgrounding.
5. **Blocked playback:** call `blockNextPlays(2)` before a one-shot turn.
   Assert Play reply appears with listening paused, liveTracks/openContexts =0.
   First retry must remain blocked with a useful alert. Second retry must produce
   speaking outputPeak >0.01, complete idle, remove Play reply and release audio.
6. **Pending/playing cleanup:** Stop or hide while thinking/speaking; once any
   pending network response settles it must not resume listening or playback.
   Navigation away during listening must release capture too.

Observe POST bodies and fail immediately if any message selects Claude, asks for
paid confirmation, or sends ambient audio/text before wake activation. Clean up
only conversations created by this test through the normal delete endpoint.
Record actual transcripts, peaks and resource counts in RESULTS.md, plus any
limitations. Recognition assertions intentionally allow punctuation differences.

`snapshot().blobUrls` includes Vosk's worker URL: compare against its initial
baseline rather than assuming all URLs belong to reply audio.
