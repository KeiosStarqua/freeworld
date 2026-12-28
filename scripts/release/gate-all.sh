#!/usr/bin/env bash
# Run the pack evidence gate for every profile/tier pair. No network/publication.
# Exits non-zero if any tier is NO-GO (expected for current candidate).
set -uo pipefail
cd "$(dirname "$0")/../.."
if [ ! -f artifacts/manifests/release-manifest.json ]; then
  echo "artifacts/manifests/release-manifest.json missing" >&2
  exit 2
fi
build=$(sha256sum artifacts/manifests/release-manifest.json | cut -d' ' -f1)
echo "BUILD=$build"
rc=0
for profile in open stewarded; do
  results="verification/results/$profile.csv"
  for tier in local pilot canary broad; do
    echo "=== mode=evidence profile=$profile tier=$tier results=$results"
    if python3 tools/verification/gate.py --profile "$profile" --tier "$tier" --build "$build" --results "$results"; then
      echo "GATE_RESULT $profile/$tier exit=0"
    else
      code=$?
      echo "GATE_RESULT $profile/$tier exit=$code"
      rc=1
    fi
  done
done
echo "GATE_ALL_EXIT=$rc (1 = at least one NO-GO; never authorizes release)"
exit "$rc"
