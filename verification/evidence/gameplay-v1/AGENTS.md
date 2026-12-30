# verification/evidence/gameplay-v1/

## Purpose

Sanitized local evidence for the gameplay-v1 completion wave (presence contract, signed world edit/write, two-browser shared E2E, loop soak, 100-client load).

## Ownership

- `README.md` — scope, commands, results and limitations.
- `presence-node.txt`, `world-storage-node.txt`, `two-browser-e2e.txt` — isolated-node test outputs.
- `loop-soak.json` — automated rules-engine loop summary.
- `load-clients.txt` / `load-clients.json` — 3-peer isolated 2→100-client convergence/restart output.

## Local Contracts

- Append-only per task; never store secrets, node data, private keys or real traces.
- Commands and results must be reproducible from the recorded scripts; do not rewrite raw output.

## Verification

- See `README.md` commands; all files regenerate from the listed scripts.

## Child DOX Index

No child documents.
