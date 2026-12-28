#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
r="${FW_RELEASE:-.}"
fdev -p "${FW_PORT:-7510}" publish --timeout 45 --code "$r/artifacts/wasm/contract.wasm" --parameters "$r/artifacts/genesis/atlas" --subscribe contract --state "$r/artifacts/genesis/genesis.json"
# World channel: separate public-room contract (built by scripts/build/compile-chat.sh).
if [[ -f "$r/artifacts/wasm/worldchat.wasm" ]]; then
  fdev -p "${FW_PORT:-7510}" publish --timeout 45 --code "$r/artifacts/wasm/worldchat.wasm" --parameters "$r/artifacts/genesis/worldchat.params" contract --state "$r/artifacts/genesis/worldchat.genesis.json"
fi
