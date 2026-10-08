---
name: Local voice runtime
description: Avoid a false dependency on Python packages when checking installed Piper models.
---

Validate local speech using the installed Piper executable, not an assumed Python ONNX runtime.

**Why:** The environment provides Piper through Nix. Working voices synthesized successfully even though Python could import neither `piper` nor `onnxruntime`; using those imports as a readiness gate incorrectly rejected both working voices.

**How to apply:** Use a short local synthesis and validate its WAV output when checking model/config compatibility. Do not install a parallel Python inference stack merely to validate the standalone runtime.
