#!/usr/bin/env bash
# Builds the separate world-chat contract (worldchat/) into bin/worldchat.*.
# Never touches bin/contract.wasm, bin/engine.wasm, bin/key or bin/genesis.json.
# Run cargo through pueue per repo rules, e.g.:
#   id=$(pueue add --group rust --print-task-id -- bash scripts/compile-chat.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.tools:$PATH"
mkdir -p bin
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target" --manifest-path worldchat/Cargo.toml
cp "worldchat/target/$target/release/freeworld_worldchat.wasm" bin/worldchat.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("bin/worldchat.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
# Parameters are the signing context; genesis is the empty bounded ring.
printf 'freeworld/chat/world' > bin/worldchat.params
printf '{"events":[]}' > bin/worldchat.genesis.json
fdev get-contract-id --code bin/worldchat.wasm --parameters bin/worldchat.params > bin/worldchat.id
cat bin/worldchat.id
