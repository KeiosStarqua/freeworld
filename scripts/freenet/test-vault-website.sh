#!/usr/bin/env bash
# Freenet website identity-vault E2E on an isolated local node (never port 7509/7510).
# Requires the built artifacts/web and a recent isolated node for website publication.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
base=$(mktemp -d)
mkdir -p "$base"/{config,data,log,xdg}
port="${FW_TEST_PORT:-17613}"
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
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then break; fi
  sleep 0.25
done
FW_PORT="$port" bash scripts/freenet/publish-state.sh
key="freeworld-vault-e2e-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
HOME="$base" XDG_CONFIG_HOME="$base/xdg" fdev website init "$key" >"$base/init.log"
HOME="$base" XDG_CONFIG_HOME="$base/xdg" fdev -p "$port" website publish --key "$key" artifacts/web --timeout 90 >"$base/publish.log" 2>&1
site=$(awk '/^URL: /{print $2}' "$base/publish.log")
if [[ -z "$site" ]]; then
  id=$(HOME="$base" XDG_CONFIG_HOME="$base/xdg" fdev website list | awk -v k="$key" '$1==k{print $2}')
  site="http://127.0.0.1:$port/v1/contract/web/$id/"
fi
url=$(echo "$site" | sed "s@127.0.0.1:7509@127.0.0.1:$port@g")
timeout 150 node tests/identity/vault-website.ts "$url"
