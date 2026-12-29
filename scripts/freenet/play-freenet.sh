#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
for exe in freenet fdev curl; do
 command -v "$exe" >/dev/null || { echo "Missing $exe. See README.md for setup."; exit 1; }
done
export FW_PORT="${FW_PORT:-7510}"
[[ "$FW_PORT" != 7509 ]] || { echo "Choose a port other than 7509 for local play."; exit 1; }
if curl -fsS --max-time 2 "http://127.0.0.1:$FW_PORT/" >/dev/null 2>&1; then
 echo "Port $FW_PORT is already in use. Set FW_PORT to a free port."; exit 1
fi
bash scripts/freenet/node.sh &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..100}; do
 kill -0 "$pid" || { echo "The Freenet node stopped during startup."; exit 1; }
 curl -fs "http://127.0.0.1:$FW_PORT/" >/dev/null && break
 sleep 0.2
done
kill -0 "$pid"
bash scripts/freenet/publish.sh --local
echo "Local play only. Keep this terminal open. Ctrl+C to stop."
wait "$pid"
