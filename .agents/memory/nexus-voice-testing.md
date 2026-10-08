---
name: NEXUS voice testing
description: Deterministic microphone testing and browser harness timing constraints
---

Inject fixed speech audio only after Vosk reports listening/recording; keep actual
recognition, local inference, synthesis and output analysers in the test path.

**Why:** A hardware-free browser cannot test the microphone directly, and feeding
audio during model loading loses the utterance. Local inference can exceed the
browser tool's individual-call time limit without failing in the app.

**How to apply:** Feed in the same browser action that observes readiness. Poll
long-running inference using separate short calls rather than one long await.
Use the checked-in voice fixture; never substitute a fake recognition result.
Vosk stops by posting a terminate message and calling self.close() in its worker;
counting only main-thread Worker.terminate() produces false leak reports.

For a full saved regression suite, use a standalone Playwright process that
supports native ESM and keeps authentication valid throughout the run.

**Why:** The browser notebook rejected dynamic ESM imports. Its adapted
background invocation eventually returned readiness timeouts and an
authentication cleanup failure, despite individually driven scenarios passing.

**How to apply:** Do not treat syntax checking or manual scenario evidence as
proof the exported runner passes; retain its actual returned report separately.

Keep the recognition model URL stable and verify the full download, not only
its availability check.

**Why:** The published server reported an available archive while the large
body transfer aborted and Vosk reported HTTP 500. Vosk also derives its
persistent extracted-model path from the supplied URL, so a new blob URL
per load can accumulate redundant model caches.

**How to apply:** Use bounded range downloads behind the stable model URL.
Verify a cold-cache worker reaches recognition readiness with real model
bytes; a successful HEAD request or a cached-model run cannot prove that.
