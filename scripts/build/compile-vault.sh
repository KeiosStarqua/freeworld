#!/usr/bin/env bash
# Builds the identity vault contract and vault-token delegate
# (contracts/identity-vault*, artifacts/wasm/identity-vault*.wasm).
# Run cargo through pueue per repo rules.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PWD/.tools:$HOME/.cargo/bin:$PATH"
mkdir -p artifacts/wasm
target=wasm32-unknown-unknown
cargo build --locked --release --target "$target" -p freeworld-identity-vault -p freeworld-identity-vault-delegate
cp "target/$target/release/freeworld_identity_vault.wasm" artifacts/wasm/identity-vault.wasm
cp "target/$target/release/freeworld_identity_vault_delegate.wasm" artifacts/wasm/identity-vault-delegate.wasm
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/identity-vault.wasm")); for (const name of ["validate_state","update_state","summarize_state","get_state_delta"]) if(!WebAssembly.Module.exports(w).some(e=>e.name===name)) throw Error("Missing "+name)'
node -e 'const w=new WebAssembly.Module(require("node:fs").readFileSync("artifacts/wasm/identity-vault-delegate.wasm")); if(!WebAssembly.Module.exports(w).some(e=>e.name==="process")) throw Error("Missing process")'
ls -l artifacts/wasm/identity-vault.wasm artifacts/wasm/identity-vault-delegate.wasm
