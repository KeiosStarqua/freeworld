# packages/chat-client/src/

## Purpose

Pure, UI-independent ephemeral chat: signed message envelope, verification, send/inbound rate limits, bounded in-memory history, transports and a local report helper. Chat is NOT durable game state.

## Ownership

- `message.js` — canonical signed body `[1, context, author, seq, name, text]` (context `freeworld/chat/<profile>`), text/name validation (200 chars / 800 bytes, no control chars, NFC), Ed25519 sign/verify with exact-key and canonical-form checks.
- `limits.js` — `SendThrottle` (1 s gap, 5 per 10 s), per-author `InboundLimiter`, `ChatHistory` (last 100, view applies mute/block at read time).
- `transport.js` — `publish/subscribe/close` transports: `LocalChatTransport`, same-origin `TabChatTransport` (BroadcastChannel).
- `world.js` — `WorldChatTransport`: World channel over the `contracts/world-chat/` contract using `openTransport` + `DurableTransportClient` (GET->subscribe->GET, `idOf` override), `status/onStatus/canPublish`, jittered reconnect, no offline queue; initial/bootstrap packets are flagged `history`.
- `channel.js` — `ChatChannel`: validate -> offline check -> throttle -> sign -> publish -> history (`OFFLINE`/`SEND_FAILED` errors), and serialised verify -> block/stale/rate checks -> history (own lines from room history/echo are kept).
- `report.js` — `chatReportInput` builds a local `createLocalReport` (subject `chat:<author>:<id16>`, no message text).
- `index.js` — public export surface.

## Local Contracts

- Never put chat into `contracts/legacy-world/src/`, WASM, outbox, replicated saves, exports, map files or roots; history is memory only and cleared on `close()`.
- Every incoming packet is verified (domain/context, bounds, canonical, signature) before display; invalid, replayed (`seq` not above the author's last) or flooding packets are dropped. Own echoes are ignored.
- Mute/block come from `packages/safety/src/preferences.js`: blocked authors are dropped at ingest, muted are hidden at read time. Reports stay local and redacted.
- Rendering is by `textContent`/escaped text only; no markup is ever built from message fields.
- World contract rules live in `contracts/world-chat/src/room.rs` (admission and ring bounds); JS only verifies. Keep limits in `message.js`/`limits.js` and `room.rs` aligned.
- No clock authority: `seq` is a monotonic local-ms counter per author; receipt time is local.

## Work Guidance

- Keep modules pure with injected `now`/transport so Node tests need no DOM. Limits mirror `docs`/README chat notes; change both together.

## Verification

- `node --test tests/chat/*.test.mjs`
- `bash scripts/freenet/test-chat-node.sh` — live local-node World channel check.

## Child DOX Index

No child documents.
