#!/usr/bin/env bash
# P00 local gate: verifies v1 fixture integrity and release-boundary artifacts.
# No network, no publication, no Rust/cargo execution.
set -euo pipefail

cd "$(dirname "$0")/../.."

fail=0
pass() { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }

check() {
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then pass "$label"; else bad "$label"; fi
}

# --- v1 immutable fixture ---
FIXTURE=tests/fixtures/legacy/v1
EXPECTED_MANIFEST_SHA=e0391f6f4d8191b47a6e02dedc267822dca5d6aca97db64e4d7cfe3568eec0b2
EXPECTED_FILE_LIST_SHA=bc2e65ad9f1f6d324fd86de006311d44c3ee40af4fc1c736ec8d6de3024a9e13
EXPECTED_ATLAS_SHA=d76e07f5db0fa9fef027dc5bb8fabdeb7d9837dd162dc89bb60101645ce10227

if [ -d "$FIXTURE" ]; then
  pass "fixture directory exists: $FIXTURE"
else
  bad "fixture directory missing: $FIXTURE"
fi

count=$(find "$FIXTURE" -type f 2>/dev/null | wc -l | tr -d ' ')
if [ "$count" = "57" ]; then pass "fixture has 57 entries"; else bad "fixture entry count is $count (expected 57)"; fi

manifest_sha=$(sha256sum "$FIXTURE/SHA256SUMS" 2>/dev/null | cut -d' ' -f1 || true)
if [ "$manifest_sha" = "$EXPECTED_MANIFEST_SHA" ]; then pass "SHA256SUMS digest matches $EXPECTED_MANIFEST_SHA"; else bad "SHA256SUMS digest is ${manifest_sha:-missing}"; fi

list_sha=$(cd "$FIXTURE" && find . -type f -printf '%P\n' | LC_ALL=C sort | sha256sum | cut -d' ' -f1)
if [ "$list_sha" = "$EXPECTED_FILE_LIST_SHA" ]; then pass "fixture sorted file list digest matches"; else bad "fixture sorted file list digest mismatch"; fi

if (cd "$FIXTURE" && sha256sum -c SHA256SUMS >/dev/null 2>&1); then
  pass "sha256sum -c SHA256SUMS: 56 listed files OK"
else
  bad "sha256sum -c SHA256SUMS failed"
fi

atlas_sha=$(sha256sum "$FIXTURE/bin/atlas" 2>/dev/null | cut -d' ' -f1 || true)
atlas_size=$(stat -c '%s' "$FIXTURE/bin/atlas" 2>/dev/null || echo 0)
atlas_last=$(tail -c 1 "$FIXTURE/bin/atlas" 2>/dev/null | od -An -tx1 | tr -d ' \n' || true)
if [ "$atlas_sha" = "$EXPECTED_ATLAS_SHA" ] && [ "$atlas_size" = "24" ] && [ "$atlas_last" = "6f" ]; then
  pass "fixture bin/atlas literal bytes (24 bytes, no trailing newline)"
else
  bad "fixture bin/atlas bytes changed"
fi

if [ "$(cat "$FIXTURE/bin/key" 2>/dev/null)" = "4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3" ]; then
  pass "fixture bin/key matches v1 atlas ID"
else
  bad "fixture bin/key mismatch"
fi

if [ ! -w "$FIXTURE/bin/atlas" ] && [ ! -w "$FIXTURE/SHA256SUMS" ]; then
  pass "fixture files are read-only"
else
  bad "fixture files are writable"
fi

# --- no live secrets / node data / traveler files ---
if [ -z "$(find "$FIXTURE" -type f \( -iname '*.traveler' -o -iname '*secret*' -o -iname '*node_data*' \) -print 2>/dev/null)" ] \
   && ! grep -rIlE 'BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY|PRIVATE KEY-----' "$FIXTURE" 2>/dev/null | grep -q .; then
  pass "no live secrets, private keys, traveler files or node data in fixture"
else
  bad "possible secret/node/traveler artifact in fixture"
fi

# --- decisions, ledger, ownership, manifest plan ---
for d in \
  0001-default-open.md 0002-conditional-stewarded.md 0003-v1-compatibility.md \
  0004-one-economy-contract-per-atlas.md 0005-independent-presence.md \
  0006-immutable-game-rule-version.md 0007-v2-saves-new-namespace.md \
  0008-opt-in-import.md 0009-zero-automatic-public-deployment.md \
  0010-open-rollback-vs-trusted-settlement.md 0011-polyglot-monorepo.md; do
  if [ -s "docs/decisions/$d" ]; then pass "decision record $d"; else bad "missing decision record docs/decisions/$d"; fi
done
if [ -s docs/decisions/README.md ]; then pass "decision index present"; else bad "decision index missing"; fi
for f in docs/module-ownership.md docs/dependency-ledger.md docs/build-manifest.md docs/architecture/monorepo.md; do
  if [ -s "$f" ]; then pass "release doc present: $f"; else bad "missing release doc: $f"; fi
done

# --- reports + JSON shape ---
if [ -s verification/reports/P00.md ]; then pass "verification/reports/P00.md present"; else bad "verification/reports/P00.md missing"; fi
if python3 - verification/reports/P00.json <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
if not p.is_file():
    raise SystemExit(1)
d = json.loads(p.read_text())
required = ["task","status","prerequisite_versions","base_sha256","manifest_sha256","profile",
            "branch_or_patch","changed_files","interface_diff","commands","environment",
            "fixtures","results","measurements","failure_evidence","residual_risks",
            "rollback","next_owner"]
missing = [k for k in required if k not in d]
if missing or d["task"] != "P00" or d["status"] not in ("PASS","FAIL","BLOCKED","UNTESTED","N/A"):
    raise SystemExit(1)
PY
then pass "verification/reports/P00.json valid and matches report template keys"; else bad "verification/reports/P00.json missing/invalid"; fi

# --- v1 verification evidence ---
if grep -q "sha256sums_check_exit: 0" verification/evidence/P00/v1-verification.txt 2>/dev/null; then
  pass "verification/evidence/P00/v1-verification.txt records checksum pass"
else
  bad "missing checksum evidence"
fi

if [ "$fail" -eq 0 ]; then
  echo "P00 LOCAL GATE: PASS (FW-001; release remains NO-GO)"
else
  echo "P00 LOCAL GATE: FAIL"
fi
exit "$fail"
