# scripts/bench/

## Purpose

P01 benchmark orchestration and bounded local-node integration wrapper.

## Ownership

- `p01.mjs` — reproduces FW-002/FW-003, generates workloads, runs 3 warmups + 30 randomized trials, stage samples, warm action, cold load, synthetic 3-peer partition reconciliation, stream tests, budgets; writes NDJSON/analysis/summary to an output directory.
- `node-integration.sh` — bounded (180 s) `scripts/freenet/test-node.sh` wrapper writing `verification/evidence/P01/node-integration.txt`.

## Local Contracts

- Heavy benchmark runs must go through pueue (`pueue add --group default ...`, wait, read log) with a wall-time limit; stop at WASM trap, repeated timeout or 75% assigned RAM.
- Node integration uses the disposable local node only; never pass `--network` or publish.
- Memory measurements are Node harness process only; browser cold load and live multi-peer partition stay UNTESTED unless separately run.
- No Rust builds: use shipped `artifacts/wasm/engine.wasm` and `artifacts/wasm/contract.wasm`.

## Work Guidance

- Keep output filenames stable under the `--out` directory so reports and evidence paths stay reproducible.
- If a new size/target is added, update `tests/perf/budgets.json` only via P00 approval and report measured scope.

## Verification

- `node scripts/bench/p01.mjs --out verification/evidence/P01` (pueue for full run) — exit 0; inspect `summary.json` and `analysis.md`.
- `bash scripts/bench/node-integration.sh` — exit 0 with local node test and fdev merge check.

## Child DOX Index

No child documents.
