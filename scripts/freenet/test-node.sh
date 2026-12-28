#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
export FW_NODE_DIR="$(mktemp -d)" FW_PORT="${FW_TEST_PORT:-17510}"
bash scripts/freenet/node.sh >"$FW_NODE_DIR/node.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; echo "Test log: $FW_NODE_DIR"' EXIT
for i in {1..60}; do
  kill -0 "$pid" || { cat "$FW_NODE_DIR/node.log"; exit 1; }
  curl -sf "http://127.0.0.1:$FW_PORT/" >/dev/null && break
  sleep 0.25
done
kill -0 "$pid"
bash scripts/freenet/publish-state.sh
timeout 70 node tests/node.mjs
FW_BACKUP="$FW_NODE_DIR/verified.json" timeout 30 node scripts/freenet/host-map.mjs --once
node -e 'const a=require(process.env.FW_NODE_DIR+"/verified.json");require("node:assert").equal(a.events.length,8)'
fdev verify-merge --wasm artifacts/wasm/contract.wasm --params artifacts/genesis/atlas --state artifacts/genesis/genesis.json --state "$FW_NODE_DIR/one" --state "$FW_NODE_DIR/two" --state "$FW_NODE_DIR/three" --transition "$FW_NODE_DIR/two" "$FW_NODE_DIR/three" --transition "$FW_NODE_DIR/one" "$FW_NODE_DIR/two"
