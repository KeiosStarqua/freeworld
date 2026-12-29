#!/usr/bin/env bash
# Builds the five World Storage Protocol v1 contract WASMs from contracts/world-storage.
# One reusable WASM per contract type (Freenet key = code hash + instance params).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
target=wasm32-unknown-unknown
mkdir -p artifacts/wasm
for pair in head:world-storage-head epoch:world-storage-epoch terrain:world-storage-terrain entities:world-storage-entities manifest:world-storage-manifest; do
  feature="${pair%%:*}"; name="${pair##*:}"
  cargo build --offline --locked --release --target "$target" -p freeworld-world-storage --features "contract-$feature,freenet-main-contract"
  cp "target/$target/release/freeworld_world_storage.wasm" "artifacts/wasm/$name.wasm"
  node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync(process.argv[1])); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)' "artifacts/wasm/$name.wasm"
done
ls -l artifacts/wasm/world-storage-*.wasm
