#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.tools:$PATH"
bin="${FW_RELEASE:-.}/bin"
fdev -p "${FW_PORT:-7510}" publish --timeout 45 --code "$bin/contract.wasm" --parameters "$bin/atlas" --subscribe contract --state "$bin/genesis.json"
