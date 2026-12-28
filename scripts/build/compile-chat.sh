#!/usr/bin/env bash
# Builds the separate world-chat contract (contracts/world-chat/) into artifacts/wasm/worldchat.*.
# Never touches artifacts/wasm/contract.wasm, artifacts/wasm/engine.wasm, artifacts/keys/key or artifacts/genesis/genesis.json.
# Run cargo through pueue per repo rules, e.g.:
#   id=$(pueue add --group rust --print-task-id -- bash scripts/build/compile-chat.sh)
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$PATH"
mkdir -p artifacts/wasm artifacts/keys artifacts/genesis
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target" --manifest-path contracts/world-chat/Cargo.toml
cp "target/$target/release/freeworld_worldchat.wasm" artifacts/wasm/worldchat.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/worldchat.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
# Parameters are the signing context; genesis is the empty bounded ring.
printf 'freeworld/chat/world' > artifacts/genesis/worldchat.params
printf '{"events":[]}' > artifacts/genesis/worldchat.genesis.json
fdev get-contract-id --code artifacts/wasm/worldchat.wasm --parameters artifacts/genesis/worldchat.params > artifacts/keys/worldchat.id
cat artifacts/keys/worldchat.id
