# Strata v1 evidence

## Purpose

Sanitized evidence for the Strata Surface presentation release: checks log,
artifact hashes, gallery fixtures, browser/standalone checks, isolated 3-node
network and 100-client convergence runs, and the release report.

## Ownership

- `checks.txt` — typecheck, architecture check, catalog validation, unit suites and fixture run (regenerate with the commands in README).
- `artifacts.sha256` — contract/worldgen WASM hashes (must match baseline) and built web artifact hashes.
- `gallery.json`, `*.jpg` — local gallery fixtures (software SwiftShader; visual/smoke only, not GPU performance qualification).
- `solo.json`, `touch.json` — standalone bundle desktop/touch checks including worker use, style toggles and WebGL context loss.
- `network.json`, `clients.json` — isolated loopback 3-node progression 2→100 and 100 WebSocket client convergence/restart checks.
- `model-coverage.txt` — generated catalog validation summary (183 models, 41 semantics) and targeted Strata art/landmark tests covering wildlife and content-registry buildings.
- `README.md` — release report: commands, PASS/FAIL/BLOCKED/NOT RUN by acceptance area, known limits, rollback.

## Local Contracts

- Evidence is generated, not hand-fabricated; raw logs are append-only. No private keys, personal identities, node data or secrets. Use only disposable loopback nodes in `scripts/lab/netns.sh`.
- Software SwiftShader results are labelled smoke only; never claim desktop p95 performance or real-browser 100-client concurrency from them. Human visual review remains pending.

## Work Guidance

Regenerate fixtures with `pnpm art:fixtures`, browser JSON with `node scripts/art/browser.ts`, network evidence with `bash scripts/lab/netns.sh node scripts/art/network.ts [--clients]`, all via pueue/hc. Do not edit committed contract WASM or generated artifacts by hand.

## Verification

- `pnpm typecheck`, `pnpm art:validate`, `node --test tests/render/*.test.ts tests/world-storage/*.test.ts`, `pnpm test:e2e`, `bash scripts/release/verify-release.sh`.

## Child DOX Index

No child documents.
