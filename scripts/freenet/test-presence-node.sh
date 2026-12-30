#!/usr/bin/env bash
# Per-region presence contract integration on an isolated local node (never port 7509/7510).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
if [[ ! -f artifacts/wasm/world-presence.wasm ]]; then
  echo "Missing artifacts/wasm/world-presence.wasm; run bash scripts/build/compile-presence.sh" >&2
  exit 1
fi
export FW_NODE_DIR="$(mktemp -d)" FW_PORT="${FW_TEST_PORT:-17614}"
bash scripts/freenet/node.sh >"$FW_NODE_DIR/node.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; echo "Test log: $FW_NODE_DIR"' EXIT
ready=0
for i in {1..80}; do
  kill -0 "$pid" || { cat "$FW_NODE_DIR/node.log"; exit 1; }
  if curl -sf "http://127.0.0.1:$FW_PORT/" >/dev/null; then ready=1; break; fi
  sleep 0.25
done
[[ "$ready" == 1 ]] || { echo "Local node did not become ready" >&2; cat "$FW_NODE_DIR/node.log"; exit 1; }
timeout 120 node tests/presence/presence-node.ts
