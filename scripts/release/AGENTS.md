# scripts/release/

## Purpose

P16 offline release engineering: deterministic release manifest, clean JS build
comparison, checksum regeneration, SBOM generation, release verification and the
tier/profile evidence gate driver. No network, no publication, no Rust build.

## Ownership

- `manifest.ts` — writes deterministic `artifacts/manifests/release-manifest.json` from current build artifacts/inputs and `--check` verifies it; validates v1 contract exports/atlas bytes/key format.
- `build-clean.sh` — two clean-directory offline JS builds via esbuild; compares build1/build2/repo `artifacts/web/` and `artifacts/web/FreeWorld.html`.
- `update-checksums.sh` — regenerates root `SHA256SUMS` over the candidate tree excluding VCS/deps/input pack/secret/transient files and itself.
- `verify-release.sh` — offline checks: v1 fixture, root checksums, local gate, manifest check, contract exports/atlas bytes, fdev-derived key when available.
- `gate-all.sh` — runs `tools/verification/gate.py` for open/stewarded × local/pilot/canary/broad with `results-*.csv`; exits non-zero while any tier is NO-GO.
- `sbom.ts` — offline lockfile/notice inventory written to `verification/evidence/P16/sbom.json` (not a vulnerability audit).

## Local Contracts

- Never publish, call network, run local cargo/rustc, edit `tests/fixtures/legacy/v1/`, or hand-edit manifests/checksums.
- Regenerate order after assembly: artifacts → `manifest.ts` → `update-checksums.sh` (checksums cover the written manifest); `verify-release.sh` must pass before recording gate results.
- Gate output is evidence inventory only, never publication authorization; `releaseAuthorized` stays false until explicit human approval.
- Keep scripts POSIX/bash + Node ESM, no new dependencies; heavy builds/tests run via pueue per project rules.

## Work Guidance

- When source or docs change, rebuild and regenerate checksums/manifest; do not patch digests.
- Keep new evidence sanitized (relative paths, no secrets/traveler/node data).

## Verification

- `bash scripts/release/build-clean.sh` (via pueue) — expected `CLEAN BUILD DETERMINISM: PASS`.
- `bash scripts/release/verify-release.sh` — expected `RELEASE VERIFY: PASS` (candidate integrity only).
- `bash scripts/release/gate-all.sh || true` — expected all NO-GO for this candidate; see `verification/evidence/P16/release-gate.txt`.

## Child DOX Index

No child documents.
