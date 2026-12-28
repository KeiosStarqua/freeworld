# tests/chat/

## Purpose

Node verification for the ephemeral chat helpers in `packages/chat-client/src/` and their store integration, using synthetic identities and in-process transports only.

## Ownership

- `chat.test.mjs` — limits, NFC/control characters, sign/verify, bad-packet rejection, send throttle, bounded history, replay/flood drops, mute/block, local report redaction, tab transport.
- `world.test.mjs` — World client against a fake Freenet socket (bootstrap order, history flag, delivery, forged packets, offline/backoff/reconnect, rejected update, store wiring).
- `world-node.mjs` — live local-node integration (not a `.test.mjs`; run via `bash scripts/freenet/test-chat-node.sh`).
- `store.test.mjs` — session `chat` getter with injected transport, no chat in map export, history cleared on close (reuses `tests/sync` mocks).

## Local Contracts

- No network, real identities or browsers; time is injected where limits are asserted.
- Chat must never appear in exports or replicated state; keep a test for that when adding behavior.

## Work Guidance

- Poll with a bounded `until()` helper (WebCrypto verify is async); never fixed sleeps.

## Verification

- `node --test tests/chat/*.test.mjs` — 21 pass.
- `bash scripts/freenet/test-chat-node.sh` — needs `freenet`/`fdev` and `bin/worldchat.*`.

## Child DOX Index

No child documents.
