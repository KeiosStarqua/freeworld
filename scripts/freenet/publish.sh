#!/usr/bin/env bash
# Run on a machine with an existing Freenet node. Public publication is explicit.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
release="${FW_RELEASE:-.}"
case "${1:-}" in
  --network) port="${FW_PORT:-7509}"; tag=network ;;
  ""|--local) port="${FW_PORT:-7510}"; tag=local
      [[ "$port" != 7509 ]] || { echo "Use your isolated development port, normally 7510."; exit 1; } ;;
  *) echo "Usage: bash scripts/freenet/publish.sh [--local|--network]"; exit 2;;
esac
key=$(cat "$release/artifacts/keys/key")
actual=$(fdev get-contract-id --code "$release/artifacts/wasm/contract.wasm" --parameters "$release/artifacts/genesis/atlas")
[[ "$actual" == "$key" ]] && grep -qF "$key" "$release/artifacts/web/world.js" || { echo "Mismatched UI or contract. Rebuild first."; exit 1; }
if [[ -f "$release/artifacts/wasm/worldchat.wasm" ]]; then
  chat=$(fdev get-contract-id --code "$release/artifacts/wasm/worldchat.wasm" --parameters "$release/artifacts/genesis/worldchat.params")
  [[ "$chat" == "$(cat "$release/artifacts/keys/worldchat.id")" ]] && grep -qF "$chat" "$release/artifacts/web/world.js" || { echo "Mismatched World channel contract. Run scripts/build/compile-chat.sh and rebuild."; exit 1; }
fi
if [[ "$release" == "." ]]; then
  [[ -f artifacts/manifests/release-manifest.json ]] || { echo "Missing artifacts/manifests/release-manifest.json. Assemble and verify release first."; exit 1; }
  if [[ -f SHA256SUMS ]] && ! sha256sum -c SHA256SUMS --quiet; then
    echo "SHA256SUMS mismatch. Rebuild and regenerate checksums/manifest first."; exit 1
  fi
fi
if [[ -f "$release/artifacts/manifests/release-manifest.json" ]]; then
  node --input-type=module - "$release" <<'JS' || { echo "Manifest artifact digest mismatch. Rebuild first."; exit 1; }
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
const release = process.argv[2]
const manifest = JSON.parse(fs.readFileSync(path.join(release, 'artifacts/manifests/release-manifest.json'), 'utf8'))
for (const [rel, meta] of Object.entries(manifest.artifacts || {})) {
  const p = path.join(release, rel)
  if (!fs.existsSync(p)) throw new Error('missing artifact ' + rel)
  const buf = fs.readFileSync(p)
  const sha = crypto.createHash('sha256').update(buf).digest('hex')
  if (sha !== meta.sha256 || buf.length !== meta.bytes) throw new Error('artifact mismatch ' + rel)
}
if (manifest.contract?.atlasId !== fs.readFileSync(path.join(release, 'artifacts/keys/key'), 'utf8').trim())
  throw new Error('manifest atlasId mismatch')
if (manifest.contract?.atlasDomain !== fs.readFileSync(path.join(release, 'artifacts/genesis/atlas'), 'utf8'))
  throw new Error('manifest atlasDomain mismatch')
console.log('Release manifest artifacts verified')
JS
fi
name="freeworld-$tag-${key:0:12}"
lookup(){ fdev website list | awk -v name="$name" '$1==name { print $2 }'; }
site=$(lookup)
if [[ -z "$site" ]]; then
  fdev website init "$name" >/dev/null
  site=$(lookup)
fi
[[ -n "$site" ]] || { echo "Could not find signing key $name"; exit 1; }
FW_RELEASE="$release" FW_PORT="$port" bash scripts/freenet/publish-state.sh
# fdev 1.0 reports its default port even for -p. Show the actual endpoint.
fdev -p "$port" website publish --key "$name" "$release/artifacts/web" | sed '/^URL:/d'
echo "Website signing key name: $name"
echo "Atlas instance: $key"
echo "Open http://127.0.0.1:$port/v1/contract/web/$site/"
