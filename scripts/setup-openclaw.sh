#!/usr/bin/env bash
# Build the supplied OpenClaw source without replacing TIGON's Node/pnpm versions.
set -euo pipefail
cd "$(dirname "$0")/.."
python - <<'PY'
import pathlib, zipfile
root = pathlib.Path(".cache/openclaw-source").resolve()
if not (root / "openclaw-main/package.json").exists():
    root.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile("attached_assets/openclaw-main_1791386384474.zip") as archive:
        for member in archive.infolist():
            if not (root / member.filename).resolve().is_relative_to(root):
                raise ValueError("Unsafe archive path")
        archive.extractall(root)
PY
cd .cache/openclaw-source/openclaw-main
npm exec --yes --package=node@24.16.0 --package=pnpm@12.5.1 -- pnpm install --frozen-lockfile --ignore-scripts
npm exec --yes --package=node@24.16.0 --package=pnpm@12.5.1 -- node --import ./scripts/tsx.mjs scripts/build-all.mts qaRuntime
npm exec --yes --package=node@24.16.0 --package=pnpm@12.5.1 -- pnpm ui:build
touch .nexus-ready
