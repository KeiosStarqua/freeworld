#!/usr/bin/env bash
# Real two-browser shared-world gameplay E2E on an isolated local Freenet node
# (never port 7509/7510): publishes artifacts/web as two websites so each browser
# context gets its own vault identity, then verifies presence contract state and
# game-log action convergence across contexts.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
if [[ ! -f artifacts/wasm/world-presence.wasm ]]; then
  echo "Missing artifacts/wasm/world-presence.wasm; run bash scripts/build/compile-presence.sh" >&2
  exit 1
fi
base="$(mktemp -d)"
port="${FW_TEST_PORT:-17616}"
mkdir -p "$base"/{config,data,log,xdg,home}
freenet local --ws-api-port "$port" --config-dir "$base/config" --data-dir "$base/data" --log-dir "$base/log" >"$base/node.log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -rf "$base"
}
trap cleanup EXIT
for i in {1..80}; do
  kill -0 "$pid" 2>/dev/null || { tail -30 "$base/node.log"; exit 1; }
  if curl -sf "http://127.0.0.1:$port/" >/dev/null; then break; fi
  sleep 0.25
done
FW_PORT="$port" bash scripts/freenet/publish-state.sh
site_for() {
  local key="$1" log="$2"
  HOME="$base/home" XDG_CONFIG_HOME="$base/xdg" fdev website init "$key" >/dev/null 2>&1 || true
  HOME="$base/home" XDG_CONFIG_HOME="$base/xdg" fdev -p "$port" website publish --key "$key" artifacts/web --timeout 90 >"$log" 2>&1
  local site
  site=$(awk '/^URL: /{print $2}' "$log")
  if [[ -z "$site" ]]; then
    local id
    id=$(HOME="$base/home" XDG_CONFIG_HOME="$base/xdg" fdev -p "$port" website list | awk -v k="$key" '$1==k{print $2; exit}')
    site="http://127.0.0.1:$port/v1/contract/web/$id/"
  fi
  site=$(echo "$site" | sed "s@127.0.0.1:7509@127.0.0.1:$port@g")
  echo "$site"
}
url_a=$(site_for "freeworld-mp-a-$$" "$base/publish-a.log")
url_b=$(site_for "freeworld-mp-b-$$" "$base/publish-b.log")
echo "Website A: $url_a"
echo "Website B: $url_b"
FW_PORT="$port" FW_URL_A="$url_a" FW_URL_B="$url_b" timeout 180 node tests/node/gameplay-browser.ts
