# 0005 · Presence is independent of durable economy

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Frequent position updates must not drive economic replay, contract state growth or authoritative movement. v1 stores presence in a latest-sample register; v2 must separate the channel while providing a documented fallback.

## Decision

- Presence uses a **separately addressable presence contract per profile**, or a documented local-only fallback when no separate channel is available. It is never mixed into the durable economic log.
- Presence packets use a separate signing context containing profile ID, author, monotonic per-author sample sequence, realm, quantized position, facing and visibility flag.
- Keep one maximum `(sequence, packetId)` per author, ordered canonically. On reconnect read the current sequence before sending. A player can spoil only their own presence stream.
- **No economic logic reads presence.** Presence timing, skew or disconnect never grants items, actions or durable effects.
- Stale avatars drop locally 15 seconds after the last strictly newer sample, swept at 1 Hz. A late GET is never fresh activity.
- Provide explicit opt-out and disclose persistence of the last published sample.
- Disable the channel in public pilots until an actor capacity policy exists. For v1 compatibility, shipped v1 presence remains unchanged in the v1 fixture.

## Consequences

- P04 owns the presence contract integration, client filtering and reconnect sequence handling; P06/P13 only render it.
- P12 tests verify presence edits do not rebuild static chunks.
- Root comparison excludes animated positions.

## Evidence

`docs/architecture/overview.md`, `ROADMAP.json` (P04 scope), and `verification/reports/P00.json`.
