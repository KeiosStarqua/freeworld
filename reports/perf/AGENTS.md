# reports/perf/

## Purpose

P14 performance, topology and capacity reports for FW-042..FW-045, with
measured hardware profile, per-peer timelines, raw-traffic summaries, failure
analysis and symbolic cost model. Raw sanitized traces live under
`evidence/P14/`.

## Ownership

- `fw-042.json` / `fw-042.md` — isolated A/B/C peer topology and peer-link state transfer.
- `fw-043.json` / `fw-043.md` — 60 s partition race, one settlement, equal roots within 60 s, three stable samples, restart/fresh-join.
- `fw-044.json` / `fw-044.md` — 8-actor/3-node steady load repetitions and thresholds.
- `fw-045.md` — separate-authorization canary WAN pilot status (no public load).
- `hardware.md`, `cost-model.md` — environment profile and symbolic compute/egress/storage cost model.

## Local Contracts

- Every number is labeled measured or proposed; never turn an unrun run into PASS.
- No private keys, node data or real identities in reports; only synthetic
  aliases, action IDs, roots and aggregate metrics.
- Reports record exact commands and whether the run was inside the private
  network namespace.

## Work Guidance

- State scope limits explicitly (e.g. v1 contract/WASM transport when v2 Rust
  cannot be built; no browser FPS/compositor measurement in Node).
- Keep raw summaries linked to `evidence/P14/` artifacts.

## Verification

- Reproduce with `scripts/lab/netns.sh node scripts/lab/scenarios.mjs` and
  `scripts/lab/netns.sh node scripts/lab/load.mjs` (via pueue for load).

## Child DOX Index

No child documents.
