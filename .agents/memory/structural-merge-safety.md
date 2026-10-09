---
name: Structural merge safety
description: Verify security-sensitive route merges beyond visible conflict markers
---
Treat automatically combined security-sensitive routes and tests as unverified even when no conflict markers remain.

**Why:** Concurrent task merging has duplicated declarations, moved unrelated handler bodies, and scrambled tests in files not listed as conflicts. Provisioning code has also been copied into unrelated handlers while its original response/error handling disappeared, without conflict markers. Marker removal alone did not detect these failures.

**How to apply:** Compare with the intact incoming version when structure looks wrong, preserve both sets of behavior, regenerate generated API files, then run the API typecheck and affected tests. Do not discard newer privacy or permission checks while restoring older routes.
