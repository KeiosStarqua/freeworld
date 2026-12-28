# packages/freenet-client/

## Purpose

Freenet-facing client primitives, kept free of durable game rules: low-level stdlib transport facade (`network.js`), exact packet/envelope identity helpers (`packet.js`), generation-fenced durable transport (`transport.js`) and batching/backoff (`batch.js`).

## Ownership

- `src/network.js` — `connect()`/transport facade over `@freenetorg/freenet-stdlib`; contract sync.
- `src/packet.js`, `src/transport.js`, `src/batch.js` — packet identity/hash helpers, `DurableTransportClient`, `BatchSender`/`JitterBackoff`/`Reconciler`.
- Consumed by `packages/world-client`, `packages/chat-client`, `scripts/freenet/host-map.mjs` and tests.

## Local Contracts

- No game state, saves, outbox persistence or UI here; world rules stay in Rust / `packages/world-client`.
- Transport must keep GET -> subscribe -> gap GET startup, envelope-identity dedup and timeout/stale fencing behavior.
- Chat reuses `DurableTransportClient` with an injected id function for its own packets.

## Verification

- `node --test tests/sync/transport.test.mjs tests/sync/batch.test.mjs tests/chat/world.test.mjs tests/node.mjs` (Node tests via `npm run test:all`; live node via `npm run test:node`).

## Work Guidance

- Keep `network.js` free of game rules; update `tests/node.mjs` and integration scripts if transport behavior changes.
