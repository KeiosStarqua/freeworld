#!/usr/bin/env bash
# Builds the deterministic procedural generator WASM for browser/workers.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
target=wasm32-unknown-unknown
mkdir -p artifacts/wasm
cargo build --offline --locked --release --target "$target" -p freeworld-worldgen
cp "target/$target/release/freeworld_worldgen.wasm" artifacts/wasm/worldgen.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/worldgen.wasm")); for (const name of ["reserve","run","size"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)' 
ls -l artifacts/wasm/worldgen.wasm
