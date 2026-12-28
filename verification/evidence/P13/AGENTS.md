# evidence/P13/

## Purpose

Sanitized P13 verification evidence: Node UI/adapter/FW-040/FW-041 logs and
traces, regression logs, isolated build/syntax check, environment and browser
availability record.

## Ownership

- `node-ui-tests.txt` — `tests/ui` output (21 pass).
- `fw-040-node.txt`, `fw-040-solo.json`, `fw-040-shared.json`,
  `fw-040-conflict-reload.json` — FW-040 store/adapter traces.
- `fw-041-node.txt`, `fw-041.json` — FW-041 scripted depleted-spawn trace.
- `regression-*.txt` — preserved v1/v2/P04–P12 Node suites rerun by P13.
- `build-check.txt` — syntax checks and isolated esbuild bundle to
  `/tmp/opencode/p13-build` (repo `dist/`/`FreeWorld.html` untouched).
- `browser-blocked.txt`, `environment.txt`, `commands.txt`.

## Local Contracts

- Append-only; do not rewrite output to hide failures.
- No private keys, passphrases, traveler files, node data or real player traces.
- Node/store/adapter traces are not browser or Rust/WASM evidence.

## Work Guidance

- Re-run with `P13_WRITE_EVIDENCE=1` for JSON traces; update the P13 report if
  commands or results change.

## Verification

- `node --test tests/ui/*.test.mjs`
- `P13_WRITE_EVIDENCE=1 node --test tests/browser-v2/fw040.test.mjs tests/browser-v2/fw041.test.mjs`
- `FW_RELEASE=/tmp/opencode/p13-build node scripts/build.mjs`

## Child DOX Index

No child documents.
