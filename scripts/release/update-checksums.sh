#!/usr/bin/env bash
# Regenerate root SHA256SUMS over the candidate tree (offline, no secrets).
# Excludes VCS/deps/build caches, input pack archive, transient/secret files and SHA256SUMS itself.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
find . -type f \
  ! -path './.git/*' \
  ! -path './node_modules/*' \
  ! -path './target/*' \
  ! -path './.tools/*' \
  ! -path './.opencode/*' \
  ! -path './atlases/*' \
  ! -path './FreeWorld-Agent-Pack/*' \
  ! -name 'FreeWorld-Agent-Pack.zip' \
  ! -name 'FreeWorld-Agent-Specs.md' \
  ! -name 'SHA256SUMS' \
  ! -name '*.zip' \
  ! -name '*.log' \
  ! -name '*.tmp' \
  ! -name '*.traveler' \
  ! -name 'FreeWorld-*.json' \
  ! -name '.DS_Store' \
  -printf '%P\0' | LC_ALL=C sort -z | xargs -0 sha256sum > "$tmp"
mv "$tmp" SHA256SUMS
trap - EXIT
echo "SHA256SUMS regenerated ($(wc -l < SHA256SUMS) files)"
