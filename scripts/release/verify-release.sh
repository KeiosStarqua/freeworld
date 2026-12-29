#!/usr/bin/env bash
# Offline release candidate integrity check. No network, no publication, no Rust build.
set -euo pipefail
cd "$(dirname "$0")/../.."
fail=0
ok() { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; fail=1; }

if (cd tests/fixtures/legacy/v1 && sha256sum -c SHA256SUMS >/tmp/fw-v1-ck.$$ 2>&1); then ok "v1 baseline fixture 56/56 checksums"; else cat /tmp/fw-v1-ck.$$; bad "v1 baseline fixture checksums"; fi
rm -f /tmp/fw-v1-ck.$$

if sha256sum -c SHA256SUMS >/tmp/fw-root-ck.$$ 2>&1; then ok "root SHA256SUMS verify candidate tree"; else tail -20 /tmp/fw-root-ck.$$; bad "root SHA256SUMS"; fi
rm -f /tmp/fw-root-ck.$$

if bash tools/verification/local-gate.sh >/tmp/fw-local-gate.$$ 2>&1; then ok "P00 local gate"; else cat /tmp/fw-local-gate.$$; bad "P00 local gate"; fi
rm -f /tmp/fw-local-gate.$$

if node scripts/release/manifest.ts --check; then ok "artifacts/manifests/release-manifest.json matches tree"; else bad "artifacts/manifests/release-manifest.json"; fi

node - <<'JS' || fail=1
const fs=require('fs')
const w=new WebAssembly.Module(fs.readFileSync('artifacts/wasm/contract.wasm'))
const names=new Set(WebAssembly.Module.exports(w).map(e=>e.name))
const req=['validate_state','update_state','summarize_state','get_state_delta']
const missing=req.filter(n=>!names.has(n))
if(missing.length){console.error('missing exports',missing);process.exit(1)}
const key=fs.readFileSync('artifacts/keys/key','utf8').trim()
if(!/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(key)){console.error('bad artifacts/keys/key');process.exit(1)}
if(fs.readFileSync('artifacts/genesis/atlas').toString('utf8')!=='freeworld/v1/archipelago'){console.error('bad artifacts/genesis/atlas');process.exit(1)}
console.log('PASS  contract exports and literal v1 atlas bytes')
JS

if command -v fdev >/dev/null 2>&1; then
  actual=$(fdev get-contract-id --code artifacts/wasm/contract.wasm --parameters artifacts/genesis/atlas 2>/tmp/fw-fdev.$$)
  if [ "$actual" = "$(cat artifacts/keys/key)" ]; then ok "artifacts/keys/key matches fdev-derived contract ID"; else bad "fdev contract ID mismatch ($actual)"; fi
  rm -f /tmp/fw-fdev.$$
else
  echo "WARN  fdev not on PATH; contract ID derivation not rechecked"
fi

if [ "$fail" -eq 0 ]; then
  echo "RELEASE VERIFY: PASS (candidate integrity only; gate/release authorization is separate)"
else
  echo "RELEASE VERIFY: FAIL"
fi
exit "$fail"
