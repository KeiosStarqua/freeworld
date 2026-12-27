# evidence/P14/

## Purpose

Raw sanitized evidence for P14 multi-node, partition and capacity runs (FW-042..FW-045).

## Ownership

- `model-summary.json` — P14 offline seeded model test summary (if written).
- `fw-042.json` — topology/fetch evidence for isolated A/B/C peers.
- `fw-043.json`, `fw-043-timeline.ndjson`, `fw-043-poll.ndjson` — partition race timeline and convergence observations.
- `fw-044-*.ndjson`, `fw-044-*.json` — load-run raw samples and summaries.
- `environment.txt`, `commands.txt`, `local-gate.txt` — versions, commands and gate output.

## Local Contracts

- Append-only for a run; never rewrite raw output to hide failures.
- Never store node data, private keys, transport keypairs, KEK/cipher files,
  real identities or unsanitized node logs.
- Synthetic keys are derived from labels and never printed.

## Work Guidance

- Record seed, tool versions, topology evidence and cleanup outcome for every
  real-node run.
- For blocked/unrun cases write the exact blocker instead of placeholder metrics.

## Verification

- `node --test tests/lab/model.test.mjs`
- `P14_WRITE_EVIDENCE=1 node --test tests/lab/model.test.mjs`
- `scripts/lab/netns.sh node scripts/lab/scenarios.mjs --out reports/perf --evidence evidence/P14`

## Child DOX Index

No child documents.
