#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.tools:$PATH"
mkdir -p bin
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target"
cp "target/$target/release/freeworld.wasm" bin/engine.wasm
cargo build --locked --release --features contract --target "$target"
cp "target/$target/release/freeworld.wasm" bin/contract.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("bin/contract.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
fdev get-contract-id --code bin/contract.wasm --parameters bin/atlas > bin/key
cat bin/key
