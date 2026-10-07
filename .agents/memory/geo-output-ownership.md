---
name: GEO output cleanup ownership
description: Why destructive GEO reconciliation requires explicit database/storage isolation confirmation.
---

Do not automatically enable destructive GEO output cleanup merely because the
current database has no references to a file. Legacy uploads have no environment
ownership marker.

**Why:** Development and production may share App Storage while having different
databases. Absence from one database cannot prove an object is orphaned globally.

**How to apply:** Keep reconciliation dry-run by default. Require the operator to
confirm that the storage prefix belongs exclusively to the connected database
before deletion; automatic scheduling must preserve this constraint.
