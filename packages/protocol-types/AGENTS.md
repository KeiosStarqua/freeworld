# packages/protocol-types/

## Purpose

Pure, type-only protocol shapes shared by TypeScript packages: signed packet envelope/identity, IDs, v1/v2 signed bodies and action args, presence sample, chat envelope/message, and the WASM engine JSON ABI request/response types. Mirrors `protocols/world/v2/specification.md` and `contracts/legacy-world/src/`; holds no runtime state or logic.

## Ownership

- `src/packet.ts` — `SignedPacket`, `IdentifiedPacket`, `PacketBody`, `SigningIdentity`, `PacketSource`.
- `src/ids.ts` — `AuthorKey`, `PacketId`, `SignatureHex`, `ProfileId`, `DomainId`, `RealmId`, `ContractKeyString`, `WorldId` aliases with their wire grammar documented.
- `src/v1.ts` — `V1Action` (Rust `game::Action` serde shape), `V1Body`, `V1Command`.
- `src/v2.ts` — `V2ActionTag`, `V2ActionArgs`, `V2Body` nine-element tuple per `protocols/world/v2/specification.md`.
- `src/presence.ts` — `PresenceSample`.
- `src/chat.ts` — `ChatBody`, `ChatSample`, `VerifiedChat`, `ChatMessage`.
- `src/engine-abi.ts` — `EngineOp`, `EngineParams`, `EngineRequest`, `EngineResultMap` and result types (`EngineMergeResult`, `EngineGridResult`, `EngineBookResult`, `EngineErrorResponse`).
- `src/index.ts` — `export type *` public surface.

## Local Contracts

- Type-only: no runtime imports, values, classes, functions or side effects; use `import type`/`export type *` so Node type stripping erases the package completely.
- Action tags/args, packet ID shapes, signing fields and bounds are frozen protocol data; change only with `protocols/world/v2/specification.md` and the Rust contracts.
- Never duplicate Rust game rules here; `EngineView`/`EngineGridResult` stay loose JSON owned by Rust.
- Consumers import type-only via `../../protocol-types/src/index.ts` and must not introduce runtime dependencies.

## Work Guidance

- Keep shapes structural and ID aliases plain strings so parsed JSON stays interchangeable.
- `world-client/src/types.ts` still carries local duplicates (`SignedPacket`, `Identity`, `EngineParams`, `PresenceSample`) pending convergence; that file is outside this package's write scope.

## Verification

- `npx tsc -p tsconfig.json 2>&1 | grep '^packages/protocol-types/'` must be empty.
- `node --test tests/chat/*.test.mjs tests/sync/*.test.mjs tests/rules.test.mjs tests/v2/*.test.mjs` covers consumer round-trips.

## Child DOX Index

No child documents.
