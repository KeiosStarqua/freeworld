#!/usr/bin/env bash
# Experimental `strata-terrace-1` solo test-world WASM artifacts.
# Builds with a custom cfg flag so the default ws1/fw-geography-1 artifacts
# and the published game contract are not touched.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
target=wasm32-unknown-unknown
mkdir -p artifacts/wasm
RUSTFLAGS="--cfg terrace_profile" cargo build --offline --locked --release --target "$target" -p freeworld-worldgen
cp "target/$target/release/freeworld_worldgen.wasm" artifacts/wasm/worldgen-terrace.wasm
RUSTFLAGS="--cfg terrace_profile" cargo build --offline --locked --release --target "$target" -p freeworld-world-game --features browser-abi
cp "target/$target/release/freeworld_world_game.wasm" artifacts/wasm/world-storage-engine-terrace.wasm
node -e 'const fs=require("node:fs"); const w=new WebAssembly.Module(fs.readFileSync("artifacts/wasm/worldgen-terrace.wasm")); for(const name of ["reserve","run","size"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name); const e=new WebAssembly.Module(fs.readFileSync("artifacts/wasm/world-storage-engine-terrace.wasm")); for(const name of ["reserve","run","size"]) if(!WebAssembly.Module.exports(e).some(x=>x.name===name)) throw Error("Missing "+name);'
ls -l artifacts/wasm/worldgen-terrace.wasm artifacts/wasm/world-storage-engine-terrace.wasm
