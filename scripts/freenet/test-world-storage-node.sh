#!/usr/bin/env bash
# World Storage v1 terrain/entity write path on an isolated local node (never port 7509/7510).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
export FW_NODE_DIR="$(mktemp -d)" FW_PORT="${FW_TEST_PORT:-17615}"
bash scripts/freenet/node.sh >"$FW_NODE_DIR/node.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; echo "Test log: $FW_NODE_DIR"' EXIT
for i in {1..60}; do
  kill -0 "$pid" || { cat "$FW_NODE_DIR/node.log"; exit 1; }
  curl -sf "http://127.0.0.1:$FW_PORT/" >/dev/null && break
  sleep 0.25
done
timeout 120 node tests/node/world-storage-node.ts
