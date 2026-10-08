#!/bin/bash
set -e
# CI=true makes pnpm non-interactive (post-merge runs with stdin closed; an
# interactive prompt like "remove modules dir?" would otherwise abort setup).
export CI=true
pnpm install --frozen-lockfile
# Backfill migrations that must run BEFORE drizzle push (push cannot add a
# NOT NULL column or a unique index to a populated table non-interactively).
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/global-competitors-hostname.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/nexus-speech-quota.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/nexus-google.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/nexus-google-retention.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/sales-runs.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/nexus-chat-retention.sql
pnpm --filter db push-force
