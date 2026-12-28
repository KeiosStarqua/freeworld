# fixtures/

## Purpose

Immutable baseline and test fixtures used for rollback and deterministic verification.

## Ownership

- `v1-baseline/` — read-only exact copy of shipped FreeWorld 0.1.0 (57 files) owned by P00 as the rollback reference.
- New package fixtures live under their own paths (e.g. `tests/fixtures/` per roadmap) and must be explicitly named disposable/synthetic.

## Local Contracts

- `v1-baseline/` is immutable: do not edit, regenerate or add/remove files. Preserve `fixtures/v1-baseline/bin/atlas` literal 24 bytes with no trailing newline and both WASM modules.
- Never store production identities, private keys, node data or live secrets in fixtures.
- Test-only identities must be synthetic and never reused for deployment.

## Work Guidance

- Copy out to a workspace before experimenting; always verify `SHA256SUMS` before use.

## Verification

- `(cd fixtures/v1-baseline && sha256sum -c SHA256SUMS)` — 56 listed files OK (57 total entries).
- `bash tools/verification/local-gate.sh` — checks file count, digest, sorted file list, literal `fixtures/v1-baseline/bin/atlas`, read-only mode and secret scan.

## Child DOX Index

No child documents; `v1-baseline/` is a raw immutable tree without project DOX files.
