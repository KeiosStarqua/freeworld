# verification/evidence/

## Purpose

Raw, sanitized verification evidence referenced by task reports and release gates.

## Ownership

- `P00/` — v1 checksum verification, environment versions, live-repo state and local gate output.
- `P01/` — baseline reproduction, fixture/workload digests, raw timing NDJSON, stream/presence NDJSON, analysis table, node integration output and budget measurements.
- `P02/` — v2 JS signing bridge tests, golden/profile summaries, FW-004..FW-007 traces/permutation reports, 1,000 seeded random trace NDJSON summary, v1 regression outputs, environment and commands.
- `P03/` — P03 JS mirror convergence tests, FW-008..FW-010 reports, tail-extension/prefix/corrupt-cache/framing summaries, 1,000 fault-schedule NDJSON, summary/delta byte benchmarks, v1 fdev/regression outputs, environment and commands.
- `P04/` — P04 sync/outbox/storage/presence/map tests and FW-011..FW-014 Node/mock evidence (no child AGENTS.md; covered by this doc).
- `P06/`..`P15/` — per-package sanitized evidence and child `AGENTS.md` files for P06 motion, P07 governance/passport, P08 economy, P09 migrations, P10 encounters, P11 progression, P12 render, P13 UI/playtest, P14 private lab, P15 security review/remediation.
- `P16/` — P16 release engineering evidence (`P16/AGENTS.md`): integration/static wiring checks, clean builds, checksums/manifest verification, Node test reruns, SBOM, release gate outputs, hygiene and environment records.
- `strata-v1/` — Strata presentation evidence (`strata-v1/AGENTS.md`): checks log, artifact hashes, gallery fixtures, browser JSON, isolated network/client JSON and release report.
- `gameplay-v1/` — gameplay completion evidence (`gameplay-v1/AGENTS.md` / `README.md`): presence and world-storage live isolated-node logs, two-browser shared E2E, loop soak JSON, and 100-client isolated load output.

## Local Contracts

- Evidence is append-only for a task; do not rewrite raw command output to hide failures.
- Never store private keys, signing keys, node data, personal traveler files or real player traces.
- Record commands, exit codes and dates so results are reproducible.
- New evidence should avoid machine-specific absolute paths where practical; prior P15-16 path findings are recorded, not silently rewritten.

## Verification

- `bash tools/verification/local-gate.sh` checks `verification/evidence/P00/v1-verification.txt` and reruns fixture checksum verification.
- P01 evidence is reproduced by `node scripts/bench/p01.mjs --out verification/evidence/P01`, `node --test tests/fixtures/reed-landing.test.mjs` and `bash scripts/bench/node-integration.sh`.
- P02 evidence is reproduced by `P02_WRITE_EVIDENCE=1 node --test tests/v2/protocol.test.mjs` (Node JS bridge/test mirror only; Rust native/WASM unverified in this environment), `node --test tests/rules.test.mjs` and `node --test tests/fixtures/reed-landing.test.mjs`.
- P03 evidence is reproduced by `P03_WRITE_EVIDENCE=1 node --test tests/convergence/convergence.test.mjs` (Node JS mirror only; Rust native/WASM and v2 contract/fdev remain BLOCKED in this environment; v1 fdev merge is a preserved-v1 contract check), `node --test tests/v2/protocol.test.mjs`, `node --test tests/rules.test.mjs` and `node --test tests/fixtures/reed-landing.test.mjs`.
- P16 evidence is reproduced by `bash scripts/release/build-clean.sh`, `bash scripts/release/update-checksums.sh`, `node scripts/release/manifest.mjs`, `bash scripts/release/verify-release.sh`, `bash scripts/release/gate-all.sh || true`, `node scripts/release/sbom.mjs`, `npm test` and the full Node suite.
- `strata-v1/` evidence is reproduced by `pnpm art:validate`, `pnpm art:fixtures`, `node scripts/art/browser.ts`, `pnpm test:e2e`, `bash scripts/lab/netns.sh node scripts/art/network.ts [--clients]`, and the release commands recorded in `verification/evidence/strata-v1/README.md`.
- `gameplay-v1/` evidence is reproduced by `bash scripts/freenet/test-presence-node.sh`, `test-world-storage-node.sh`, `test-gameplay-browser.sh`, `node tests/node/gameplay-loop.ts`, `bash scripts/lab/netns.sh node scripts/art/network.ts --clients`, and the commands in `verification/evidence/gameplay-v1/README.md`.

## Child DOX Index

- `P06/AGENTS.md` — P06 motion evidence.
- `P07/AGENTS.md` — P07 governance/passport evidence.
- `P08/AGENTS.md` — P08 economy evidence.
- `P09/AGENTS.md` — P09 migrations/snapshot evidence.
- `P10/AGENTS.md` — P10 encounter evidence.
- `P11/AGENTS.md` — P11 progression evidence.
- `P12/AGENTS.md` — P12 render/accessibility evidence.
- `P13/AGENTS.md` — P13 UI/FW-040/FW-041 evidence.
- `P14/AGENTS.md` — P14 private lab evidence.
- `P15/AGENTS.md` — P15 security review evidence (remediation under `P15/remediation/`).
- `P16/AGENTS.md` — P16 release engineering evidence.
- `strata-v1/AGENTS.md` — Strata presentation evidence.
