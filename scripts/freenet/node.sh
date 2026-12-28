#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
dir="${FW_NODE_DIR:-$HOME/.local/share/freeworld-dev}"
mkdir -p "$dir"/{config,data,logs}
exec freenet local --ws-api-port "${FW_PORT:-7510}" --config-dir "$dir/config" --data-dir "$dir/data" --log-dir "$dir/logs"
