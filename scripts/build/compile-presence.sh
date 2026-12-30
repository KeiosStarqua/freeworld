#!/usr/bin/env bash
# Builds the separate per-region presence contract (contracts/presence/) into artifacts/wasm/world-presence.wasm.
# Never touches the game, chat or vault artifacts.
# Run cargo through pueue per repo rules, e.g.:
#   id=$(pueue add --group rust --print-task-id -- bash scripts/build/compile-presence.sh)
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
mkdir -p artifacts/wasm
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target" --manifest-path contracts/presence/Cargo.toml
cp "target/$target/release/freeworld_presence.wasm" artifacts/wasm/world-presence.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/world-presence.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
echo "artifacts/wasm/world-presence.wasm built"
