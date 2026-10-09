# PostgreSQL provisioning coverage

Run from the repository root:

```sh
pnpm --filter @workspace/api-server exec vitest run src/routes/me.provision.postgres.test.ts src/routes/me.provision.test.ts
```

The PostgreSQL suite requires `initdb` and `pg_ctl` on `PATH` and a non-root
Unix user. Missing prerequisites fail the suite rather than silently skipping it.
It creates a temporary cluster under the OS temporary directory, listens only on
a private Unix socket, and overrides `DATABASE_URL` inside its isolated Vitest
worker before importing the real database module. It never connects to the
development or production database. Teardown closes the HTTP server and pool,
stops PostgreSQL, removes the temporary directory, and restores the environment.

DDL is generated from the current users, role enum, and audit-log Drizzle schemas.
Clerk alone is mocked. Table locks and `pg_stat_activity` ensure both requests
reach real blocked writes before releasing them; no fake constraint exceptions
or scheduling sleeps determine the race outcome.

Coverage includes independent email/Clerk uniqueness, simultaneous same-identity
creation (viewer and allowlisted admin), recovery on retry after PostgreSQL
`23505`, and simultaneous stale-identity relinks preserving or upgrading roles.
An existing admin fixture deliberately excludes different-identity first-admin
assignment races. Duplicate insertion currently returns a generic 500 for the
losing request; retry must return the single persisted account.
