#!/usr/bin/env bash
# Two clean-directory JS builds (offline esbuild, no cargo/rustc) and hash comparison.
# Usage: bash scripts/release/build-clean.sh [outdir]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="${1:-/tmp/opencode/fw-p16-clean-build}"
rm -rf "$OUT"
mkdir -p "$OUT"
for n in 1 2; do
  d="$OUT/build$n"
  mkdir -p "$d/scripts/build" "$d/artifacts"
  cp -a "$ROOT/apps" "$ROOT/packages" "$ROOT/content" "$ROOT/examples" "$ROOT/third_party" "$d/"
  cp -a "$ROOT/artifacts/genesis" "$ROOT/artifacts/keys" "$ROOT/artifacts/wasm" "$d/artifacts/"
  cp -a "$ROOT/LICENSE" "$ROOT/package.json" "$ROOT/pnpm-lock.yaml" "$ROOT/pnpm-workspace.yaml" "$ROOT/tsconfig.json" "$ROOT/tsconfig.base.json" "$d/"
  cp -a "$ROOT/scripts/build/build.ts" "$ROOT/scripts/build/build-vite.ts" "$d/scripts/build/"
  ln -s "$ROOT/node_modules" "$d/node_modules"
  (cd "$d" && node scripts/build/build.ts) > "$OUT/build$n.log" 2>&1
  (cd "$d" && sha256sum artifacts/web/index.html artifacts/web/world.css artifacts/web/world.js artifacts/web/FreeWorld.html) > "$OUT/build$n.sha256"
done
cat "$OUT/build1.log"
echo '--- build1 hashes ---'
cat "$OUT/build1.sha256"
echo '--- build2 hashes ---'
cat "$OUT/build2.sha256"
if ! diff -u "$OUT/build1.sha256" "$OUT/build2.sha256"; then
  echo 'CLEAN BUILD DETERMINISM: FAIL (build1 != build2)'
  exit 1
fi
(cd "$ROOT" && sha256sum artifacts/web/index.html artifacts/web/world.css artifacts/web/world.js artifacts/web/FreeWorld.html) > "$OUT/repo.sha256"
if ! diff -u "$OUT/build1.sha256" "$OUT/repo.sha256"; then
  echo 'CLEAN BUILD DETERMINISM: FAIL (repo artifacts stale vs clean build)'
  exit 1
fi
echo 'CLEAN BUILD DETERMINISM: PASS (2 clean builds match; repo artifacts match)'
