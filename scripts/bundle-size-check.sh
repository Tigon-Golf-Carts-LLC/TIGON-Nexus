#!/usr/bin/env bash
# bundle-size-check.sh — Warn before publishing if the upload bundle is too big.
#
# Publishing once failed with HTTP 413 because caches bloated the upload
# bundle. This script measures what would actually be uploaded on publish:
# the workspace MINUS node_modules, .git, and every path listed in
# .replitignore. It reports the biggest contributors and warns clearly when
# the size approaches the deployment upload limit.
#
# Usage:
#   bash scripts/bundle-size-check.sh
#
# Tunables (env vars, sizes in MiB):
#   BUNDLE_LIMIT_MB   hard limit for the upload bundle   (default 8192 = 8 GiB)
#   BUNDLE_WARN_PCT   warn when usage exceeds this %      (default 70)
#
# Exit codes:
#   0  bundle size OK
#   1  bundle size over the limit (publishing will very likely fail)
#   2  bundle size in the warning zone (approaching the limit)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

LIMIT_MB="${BUNDLE_LIMIT_MB:-8192}"
WARN_PCT="${BUNDLE_WARN_PCT:-70}"

# ── Build the exclusion list ──────────────────────────────────────────────────
# Always excluded from the publish bundle:
EXCLUDES=(".git" "node_modules")

# Paths from .replitignore (dockerignore-style; we support the plain
# path/prefix patterns actually used in this repo — comments and blank
# lines are skipped, negations are not supported and flagged loudly).
if [[ -f .replitignore ]]; then
  while IFS= read -r line; do
    line="${line%%$'\r'}"
    # strip trailing whitespace
    line="$(printf '%s' "$line" | sed -e 's/[[:space:]]*$//')"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ "$line" == !* ]]; then
      echo "WARNING: negation pattern '$line' in .replitignore is not supported by this checker; sizes may be underestimated." >&2
      continue
    fi
    # normalize leading ./ or /
    line="${line#./}"
    line="${line#/}"
    line="${line%/}"
    EXCLUDES+=("$line")
  done < .replitignore
fi

# du exclude args: match the path itself anywhere in the tree (dockerignore
# semantics for a bare name match at any depth for directories like
# node_modules; root-anchored entries like .local match at the root).
DU_ARGS=()
for e in "${EXCLUDES[@]}"; do
  DU_ARGS+=("--exclude=./$e" "--exclude=$e")
done

# ── Measure total bundle size ─────────────────────────────────────────────────
TOTAL_KB=$(du -sk "${DU_ARGS[@]}" . | awk '{print $1}')
TOTAL_MB=$(( (TOTAL_KB + 1023) / 1024 ))
PCT=$(( TOTAL_MB * 100 / LIMIT_MB ))

echo "============================================================"
echo "  PUBLISH BUNDLE SIZE CHECK"
echo "============================================================"
echo ""
echo "Excluded from measurement (not uploaded on publish):"
for e in "${EXCLUDES[@]}"; do
  echo "   - $e"
done
echo ""
printf "Estimated upload bundle size: %'d MiB of %'d MiB limit (%d%%)\n" \
  "$TOTAL_MB" "$LIMIT_MB" "$PCT"
echo ""

# ── Biggest contributors ──────────────────────────────────────────────────────
echo "Top 15 largest directories in the bundle:"
# depth-2 breakdown, same exclusions, sorted by size
du -k --max-depth=2 "${DU_ARGS[@]}" . 2>/dev/null \
  | sort -rn \
  | awk '$2 != "." && shown < 15 { printf "   %8.1f MiB  %s\n", $1/1024, $2; shown++ }'
echo ""

echo "Top 10 largest individual files in the bundle:"
PRUNE_ARGS=( -name .git -o -name node_modules )
for e in "${EXCLUDES[@]}"; do
  PRUNE_ARGS+=( -o -path "./$e" )
done
find . \( "${PRUNE_ARGS[@]}" \) -prune -o -type f -print 2>/dev/null \
  | xargs -r du -k 2>/dev/null \
  | sort -rn \
  | awk 'shown < 10 { printf "   %8.1f MiB  %s\n", $1/1024, $2; shown++ }'
echo ""

# ── Verdict ───────────────────────────────────────────────────────────────────
if (( TOTAL_MB >= LIMIT_MB )); then
  echo "✗ FAIL: bundle (${TOTAL_MB} MiB) is OVER the ${LIMIT_MB} MiB upload limit."
  echo "  Publishing will very likely fail with HTTP 413."
  echo "  Fix: delete/relocate the large paths above, or add them to .replitignore."
  exit 1
elif (( PCT >= WARN_PCT )); then
  echo "⚠ WARNING: bundle (${TOTAL_MB} MiB) is at ${PCT}% of the ${LIMIT_MB} MiB limit."
  echo "  Publishing still works, but you are approaching the ceiling."
  echo "  Consider trimming or .replitignore-ing the large paths above."
  exit 2
else
  echo "✓ OK: bundle size is comfortably under the limit."
  exit 0
fi
