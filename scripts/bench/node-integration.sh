#!/usr/bin/env bash
# Bounded local Freenet node integration check for P01 (no public network).
set -uo pipefail
cd "$(dirname "$0")/../.."
out="${1:-evidence/P01/node-integration.txt}"
set +e
timeout 180 bash scripts/test-node.sh >"$out" 2>&1
rc=$?
echo "node_integration_exit: $rc" | tee -a "$out"
exit "$rc"
