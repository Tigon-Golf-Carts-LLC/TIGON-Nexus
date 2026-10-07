# GEO output reconciliation

Run in the environment whose database owns the outputs:

```sh
pnpm --filter @workspace/scripts geo:reconcile --dry-run
```

The one-shot job reports candidates, protected references, recent/unsafe files,
individual deletion failures, and active-run skips as JSON. Dry-run is the default.
It does not download file contents or contact AI providers.

After reviewing the dry-run, and **only if the configured private storage prefix
is used exclusively by this database**, enable deletion:

```sh
pnpm --filter @workspace/scripts geo:reconcile --delete --confirm-exclusive-storage
```

Do not run deletion against a development copy if production uses the same prefix.
Legacy objects have no database/environment ownership marker. The confirmation is
an operator assertion, not automatic environment detection.

Only UUID output objects older than seven days (both creation and last update)
are candidates. Missing/invalid timestamps or generations and unknown filenames
are retained. All saved execution metadata is searched, without status, site,
date or row-count filters. Nested and legacy references are protected too.

The job skips while a GEO run holds its site advisory lock. It briefly prevents
new run inserts and execution updates while checking references and deleting.
This closes the upload/persistence race even for runs exceeding the safety window.
Keep the existing per-site advisory lock around the whole GEO run lifecycle.
Generation preconditions protect objects replaced since listing.

No automatic deletion schedule is enabled. An operator can schedule this command
in the owning environment after confirming isolation. Exit code 1 means failure,
partial deletion, or an active-run skip (retry later); successful dry-runs and
completed cleanups exit 0. Listings over 10,000 objects fail without deletion.
Storage failures leave undeleted objects eligible for a future retry.
