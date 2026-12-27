# evidence/P12/

## Purpose

Sanitized raw evidence for P12 rendering, mobile and accessibility: pre-change baseline profile, Node test output and FW-037/FW-038/FW-039 harness records.

## Ownership

- `baseline-profile.json` — source/fixture baseline counts and hotspots captured before P12 edits.
- `fw-037.json` — presence/edit chunk invalidation counters (Node harness scope).
- `fw-038.json` — 20 realm switch resource-lifecycle simulation; 1080p GPU frame gate marked BLOCKED.
- `fw-039.json` — physical Android/iPhone acceptance marked UNTESTED.
- `summary.json`, `node-prep-timings.ndjson` — Node render-prep timings (not GPU frame times).
- `node-tests.txt`, `benchmark-pueue-log.txt`, `build-check.txt`, `commands.txt` — raw command output (append-only; failures kept).

## Local Contracts

- Never rewrite raw output to hide failures; no secrets, traveler files, node data or real traces.
- Label Node-only measurements as render-prep/lifecycle, never as browser/WebGL/GPU frame times.
- Browser/GPU/physical-mobile evidence stays UNTESTED/BLOCKED until real hardware/runner evidence is added by a later owner.

## Work Guidance

- Reproduce with `node tests/render/baseline-profile.mjs --out evidence/P12`, `node --test tests/render/render.test.mjs` and the pueue benchmark command in `reports/P12.md`.

## Verification

- `node --test tests/render/render.test.mjs`
- `node tests/render/benchmark.mjs --out evidence/P12`

## Child DOX Index

No child documents.
