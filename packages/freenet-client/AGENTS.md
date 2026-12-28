# packages/freenet-client/

## Purpose

Freenet-facing client primitives, kept free of durable game rules: low-level stdlib transport facade (`network.ts`), exact packet/envelope identity helpers (`packet.ts`), generation-fenced durable transport (`transport.ts`) and batching/backoff (`batch.ts`).

## Ownership

- `src/network.ts` — `connect()`/transport facade over `@freenetorg/freenet-stdlib`; contract sync.
- `src/packet.ts`, `src/transport.ts`, `src/batch.ts` — packet identity/hash helpers, `DurableTransportClient`, `BatchSender`/`JitterBackoff`/`Reconciler`.
- Consumed by `packages/world-client`, `packages/chat-client`, `scripts/freenet/host-map.mjs` and tests.

## Local Contracts

- No game state, saves, outbox persistence or UI here; world rules stay in Rust / `packages/world-client`.
- Transport must keep GET -> subscribe -> gap GET startup, envelope-identity dedup and timeout/stale fencing behavior.
- Chat reuses `DurableTransportClient` with an injected id function for its own packets.
- Envelope/identity types (`SignedPacket`, `PacketId`, `PacketBody`, `PacketSource`) come type-only from `packages/protocol-types`; do not redeclare them here.

## Verification

- `node --test tests/sync/transport.test.mjs tests/sync/batch.test.mjs tests/chat/world.test.mjs tests/node.mjs` (Node tests via `pnpm test:all`; live node via `pnpm test:node`).

## Work Guidance

- Keep `network.ts` free of game rules; update `tests/node.mjs` and integration scripts if transport behavior changes.

## Typing

- Strict TypeScript, zero `tsc` errors (`npx tsc -p tsconfig.json 2>&1 | grep '^packages/freenet-client'`). Injected test/network hooks are typed structurally; runtime inputs are validated before use.
- Erasable syntax only (Node 22 runs `.ts` directly).
