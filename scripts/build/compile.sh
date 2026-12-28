#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
mkdir -p artifacts/wasm artifacts/keys artifacts/genesis
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target" -p freeworld
cp "target/$target/release/freeworld.wasm" artifacts/wasm/engine.wasm
cargo build --locked --release --features contract --target "$target" -p freeworld
cp "target/$target/release/freeworld.wasm" artifacts/wasm/contract.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/contract.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
fdev get-contract-id --code artifacts/wasm/contract.wasm --parameters artifacts/genesis/atlas > artifacts/keys/key
cat artifacts/keys/key
