# tests/fixtures/

## Purpose

Deterministic synthetic identities, Reed Landing v1 replay fixture/digests, and workload generator for P01 baseline reproduction.

## Ownership

- `legacy/v1/` — read-only exact copy of shipped FreeWorld 0.1.0 (57 files) owned by P00 as the rollback reference. It is immutable: do not edit, regenerate or add/remove files. Preserve its `bin/atlas` literal 24 bytes with no trailing newline and both WASM modules. Always verify `SHA256SUMS` before use and never store production identities, private keys, node data or live secrets in it.
- `identity.mjs` — test-only deterministic Ed25519 identities derived from labels; never deployment keys.
- `canonical.mjs` — canonical JSON, digests and attempted/valid/rejected/pending counts.
- `reed-landing.v1.json` — exact copy of the 41-packet `examples/Reed-Landing.json` export.
- `reed-landing.expected.json` — recorded sorted state/outcome/inventory digests and expected shape.
- `terrain-7351-resources.json` — v1 seed 7351 resource tile coordinates captured from `bin/engine.wasm` grid.
- `workloads.mjs`, `generate.mjs` — deterministic generators for `linear-name`, `branching-8` and `realistic-mix` at sizes 10/100/500/2000/10000.
- `reed-landing.test.mjs` — `node --test` checks for FW-002 and FW-003.
- `v2/profile.json` — P02 profile descriptor, constants, genesis/profile ID and intent/presence/moderation/receipt domains (fixture version 1).
- `v2/golden-intents.json` — 21 byte-exact signed v2 bodies (all 20 durable action schemas + seq2 chain vector) and the NFC normalization vector; synthetic label-derived test keys only, no private keys stored.
- `world-storage/v1/` — World Storage v1 golden vectors: `worldgen-golden.json` (from `worldgen.wasm`, asserted by Rust native test) and `codec-vectors.json` (from Rust `world-protocol` example, asserted by TS codec test). Regenerate with `node scripts/build/world-storage-fixtures.ts` and the Rust vectors example; never hand-edit.
- `v2/p03-sync-vectors.json` — P03 fixed binary summary/delta/contract-state/prefix-digest framing vectors with synthetic packet bytes only; regenerate with `node tests/convergence/make-sync-vectors.mjs`.

## Local Contracts

- All identities and keys are synthetic test vectors; never store private keys, deployment identities or live secrets.
- Fixtures are deterministically regenerated from fixed labels/recipes; do not depend on wall clock, randomness or network.
- `reed-landing.v1.json` must remain byte-identical to `tests/fixtures/legacy/v1/examples/Reed-Landing.json`.
- `legacy/v1/` is frozen v1 rollback material: no writes, only `(cd tests/fixtures/legacy/v1 && sha256sum -c SHA256SUMS)` checks and `local-gate.sh`.
- `linear-name` is a single-author chain; `branching-8` has 8 authors branching from root plus one pending orphan; `realistic-mix` uses the 20-step 40/25/20/15 pattern.
- Regenerate v2 golden fixtures with `node tests/v2/make-fixtures.mjs`; fixture version 1 is frozen in `docs/protocol-v2.md` and must reproduce on Rust native/WASM/JS. Never rewrite v1 fixtures for v2 work.
- P03 sync framing vectors are additive under `v2/p03-sync-vectors.json` (fixture_version 1) and must stay byte-identical between `rules/v2/sync.rs` and `tests/convergence/sync.mjs`; they are not validity proofs and contain no keys or signed bodies.

## Work Guidance

- Update `reed-landing.expected.json` only when the immutable game rules/domain intentionally change; v1 domain changes are forbidden for compatibility.
- Keep fixture writes limited to this folder; evidence goes under `evidence/P01/`.

## Verification

- `(cd tests/fixtures/legacy/v1 && sha256sum -c SHA256SUMS)` — 56 listed files OK (57 total entries).
- `bash tools/verification/local-gate.sh` — verifies legacy/v1 file count, digest, sorted file list, literal `bin/atlas` bytes, read-only mode and secret scan.
- `node --test tests/fixtures/reed-landing.test.mjs` — 5 tests, includes correct baseline and deliberate mismatch failure.
- `node tests/fixtures/generate.mjs <kind> <size>` — regenerate workload summary deterministically.

## Child DOX Index

No child documents.
