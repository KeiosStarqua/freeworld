#!/usr/bin/env bash
# Builds the six World Storage Protocol v1 contract WASMs from contracts/world-storage
# plus the browser game-rules engine WASM from crates/world-game.
# One reusable WASM per contract type (Freenet key = code hash + instance params).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
target=wasm32-unknown-unknown
mkdir -p artifacts/wasm
for pair in head:world-storage-head epoch:world-storage-epoch terrain:world-storage-terrain entities:world-storage-entities manifest:world-storage-manifest game:world-storage-game; do
  feature="${pair%%:*}"; name="${pair##*:}"
  cargo build --offline --locked --release --target "$target" -p freeworld-world-storage --features "contract-$feature,freenet-main-contract"
  cp "target/$target/release/freeworld_world_storage.wasm" "artifacts/wasm/$name.wasm"
  node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync(process.argv[1])); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)' "artifacts/wasm/$name.wasm"
done
cargo build --offline --locked --release --target "$target" -p freeworld-world-game --features browser-abi
cp "target/$target/release/freeworld_world_game.wasm" "artifacts/wasm/world-storage-engine.wasm"
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/world-storage-engine.wasm")); for (const name of ["reserve","run","size"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
ls -l artifacts/wasm/world-storage-*.wasm
