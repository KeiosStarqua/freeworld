#!/usr/bin/env bash
# Run on a machine with an existing Freenet node. Public publication is explicit.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.tools:$PATH"
release="${FW_RELEASE:-.}"
case "${1:-}" in
  --network) port="${FW_PORT:-7509}"; tag=network ;;
  ""|--local) port="${FW_PORT:-7510}"; tag=local
      [[ "$port" != 7509 ]] || { echo "Use your isolated development port, normally 7510."; exit 1; } ;;
  *) echo "Usage: bash scripts/publish.sh [--local|--network]"; exit 2;;
esac
key=$(cat "$release/bin/key")
actual=$(fdev get-contract-id --code "$release/bin/contract.wasm" --parameters "$release/bin/atlas")
[[ "$actual" == "$key" ]] && grep -qF "$key" "$release/dist/world.js" || { echo "Mismatched UI or contract. Rebuild first."; exit 1; }
name="freeworld-$tag-${key:0:12}"
lookup(){ fdev website list | awk -v name="$name" '$1==name { print $2 }'; }
site=$(lookup)
if [[ -z "$site" ]]; then
  fdev website init "$name" >/dev/null
  site=$(lookup)
fi
[[ -n "$site" ]] || { echo "Could not find signing key $name"; exit 1; }
FW_RELEASE="$release" FW_PORT="$port" bash scripts/publish-state.sh
# fdev 1.0 reports its default port even for -p. Show the actual endpoint.
fdev -p "$port" website publish --key "$name" "$release/dist" | sed '/^URL:/d'
echo "Website signing key name: $name"
echo "Atlas instance: $key"
echo "Open http://127.0.0.1:$port/v1/contract/web/$site/"
