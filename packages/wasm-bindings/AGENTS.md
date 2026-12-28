# packages/wasm-bindings/

## Purpose

Browser WebAssembly bridge and signing helpers used by the client, tools and tests.

## Ownership

- `src/core.ts` — `createEngine(wasm, domain)` JSON ABI wrapper, `newIdentity()` and `sign(identity, domain, realm, parent, action)`.
- `src/index.ts` — package entry re-export.

## Local Contracts

- The ABI wraps the shipped `artifacts/wasm/engine.wasm` exports (`reserve`, `run`, `size`, `memory`); keep the JSON request/response contract stable.
- Request/response and signing shapes (`EngineParams`, `EngineResultMap`, `EngineOp`, `SigningIdentity`, `SignedPacket`, `V1Action`) are imported type-only from `packages/protocol-types`.
- Signing message format is `JSON.stringify([domain, pk, realm, parent, action])`; do not change it without protocol/domain version change.
- No durable game rules here; Rust remains authoritative.

## Verification

- `node --test tests/rules.test.mjs tests/v2/protocol.test.mjs` and `pnpm build`.

## Typing

- Strict TypeScript, zero `tsc` errors (`npx tsc -p tsconfig.json 2>&1 | grep '^packages/wasm-bindings'`); WASM exports are narrowed from `unknown` via the local `EngineExports` interface.
