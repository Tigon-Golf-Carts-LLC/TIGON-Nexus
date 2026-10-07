#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm exec --yes --package=node@24.16.0 -- npm install --prefix "$PWD/.cache/openclaw-release" --cache "$PWD/.cache/openclaw-npm" --ignore-scripts --omit=dev --save-exact openclaw@2026.9.8
test -f .cache/openclaw-release/node_modules/openclaw/dist/entry.js
test -f .cache/openclaw-release/node_modules/openclaw/dist/control-ui/index.html
touch .cache/openclaw-release/.nexus-ready
