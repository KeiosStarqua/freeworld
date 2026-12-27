#!/usr/bin/env bash
# Run a P14 lab command in a fresh disposable user+network namespace.
# Only loopback exists inside; no host or public network is reachable.
set -euo pipefail
cd "$(dirname "$0")/../.."
if ! command -v unshare >/dev/null || ! command -v ip >/dev/null || ! command -v iptables >/dev/null; then
  echo "P14 lab requires Linux unshare, ip and iptables for an isolated network namespace" >&2
  exit 78
fi
exec unshare -Urn sh -c 'set -e; export FW_LAB_NETNS=1; ip link set lo up; exec "$@"' sh "$@"
