# packages/wasm-bindings/

## Purpose

Browser WebAssembly bridge and signing helpers used by the client, tools and tests.

## Ownership

- `src/core.js` — `createEngine(wasm, domain)` JSON ABI wrapper, `newIdentity()` and `sign(identity, domain, realm, parent, action)`.
- `src/index.js` — package entry re-export.

## Local Contracts

- The ABI wraps the shipped `artifacts/wasm/engine.wasm` exports (`reserve`, `run`, `size`, `memory`); keep the JSON request/response contract stable.
- Signing message format is `JSON.stringify([domain, pk, realm, parent, action])`; do not change it without protocol/domain version change.
- No durable game rules here; Rust remains authoritative.

## Verification

- `node --test tests/rules.test.mjs tests/v2/protocol.test.mjs` and `npm run build`.
