# contracts/presence/

## Purpose

Standalone bounded per-region presence Freenet contract (`freeworld-presence`): one contract instance per world prefix, epoch, realm and region keeps the latest signed `Here` sample per author (≤64 authors).

## Ownership

- `src/lib.rs` — Freenet contract ABI (`validate_state`, `update_state`, `summarize_state`, `get_state_delta`).
- `src/rules.rs` — pure params (`FWPR1` + 8-byte world prefix + epoch + region + realm), packet validation (canonical `Here` tuple, Ed25519, bounds, domain/realm binding), per-author max merge, 64-author deterministic cap, canonical JSON state `{"events":[...]}` and summary/delta.
- `src/tests.rs` — validity/rejection/merge/commutativity/cap/summary tests.
- `../../scripts/build/compile-presence.sh` — builds `artifacts/wasm/world-presence.wasm`.

## Local Contracts

- Presence is UI-only and never authoritative for material game decisions or durable roots.
- Installed state is canonical JSON sorted by author; deltas accept a bare packet array or `{"events"}` with ≤16 packets; invalid packets reject the whole update.
- No host clock/RNG; merge is commutative, idempotent and associative.
- Contract edits change its code hash and therefore every region contract key; publish via a new profile/epoch rather than mutating old instances.

## Verification

- `cargo test --offline -p freeworld-presence` (via pueue rust group).
- `bash scripts/build/compile-presence.sh` checks the four exported ABI functions.
- `bash scripts/freenet/test-presence-node.sh` runs live isolated-node publish/subscribe/baseline/update/multi-author checks.

## Child DOX Index

No child documents.
