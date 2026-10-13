---
name: GitHub LFS remote mismatch
description: Diagnose GitHub sync failures caused by inherited internal Replit LFS endpoints.
---

Compare the failing remote's Git URL with its explicit LFS URL before changing SSH trust.

**Why:** A remote pointing at GitHub retained an LFS override pointing at Replit's internal SSH server. Git operations and large-file transfers therefore contacted different servers. The resulting host-key failure looked like a GitHub authentication problem, but removing only the mismatched override restored the derived GitHub HTTPS LFS endpoint. Read-only GitHub access and local LFS integrity checks succeeded.

**How to apply:** If this recurs, inspect current configuration rather than relying on a remembered remote name. Remove an internal LFS override only when that same remote now points to GitHub. Preserve internal task remotes, tracked archives, and SSH verification. Successful remote listing does not prove that a full LFS upload has completed.
