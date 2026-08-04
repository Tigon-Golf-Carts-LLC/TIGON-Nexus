#!/bin/bash
set -e
# CI=true makes pnpm non-interactive (post-merge runs with stdin closed; an
# interactive prompt like "remove modules dir?" would otherwise abort setup).
export CI=true
pnpm install --frozen-lockfile
pnpm --filter db push-force
