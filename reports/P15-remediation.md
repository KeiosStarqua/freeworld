# P15 remediation — source bug fixes

**Date:** 2026-12-27 · **Scope:** actionable source findings from P15 security review (`reports/security/issues.json`) · **No Rust/cargo, no generated `dist/`/`FreeWorld.html`, no docs/ edits, no commit/stage.**

## Fixed findings

| Finding | Status | Fix |
| --- | --- | --- |
| **P15-01** high | FIXED | Added browser-safe `src/sync/verify.js` (`verifyPacket`) validating v1/v2 envelope bounds, domain, canonical v2 body, v1 Here bounds and Ed25519 signatures before any local-state or durable mutation. `src/store.js` now verifies incoming packets, runs engine `merge` (with per-packet isolation on failure) before `packetById`/`durablePackets`/`commitIncoming`, ignores stored invalid rows on reload (verified filter + tolerant reset/merge fallback), and keeps a stored valid twin when an invalid row shares its body. Valid v1 packets rejected by game rules remain logged/rejected by the engine as before. |
| **P15-06** high | FIXED | `src/sync/transport.js` dedup key is now full envelope identity (`body ID + signature`), so an invalid twin cannot suppress a later valid signature; store verification remains the admission gate. |
| **P15-02** medium | FIXED | `src/passport.js` `confirmRestore` resumes the paused outbox after a successful commit as well as after failure; cancel/unconfirmed restore never pauses or resumes. |
| **P15-03** medium | FIXED | `src/store.js` `previewImport` defaults `confirmed` to `false`; `store.import` requires explicit `{confirmed:true}` or `MERGE_SHARED` confirmation for both solo/shared and returns `{committed:false, code:'CONFIRM_REQUIRED', reason:'CONFIRMATION_REQUIRED'}` otherwise. Existing UI adapter and Reed loader already pass explicit confirmation. |
| **P15-04** medium | FIXED | v1 legacy DB access is opt-in only (`importLegacy:true` or `skipLegacy:false`); default sessions never open/create/write `freeworld-<space>`. `openV1Legacy` is read-only for existing saves (`create:true` only for explicit fixture seeding), and identity is persisted in the v2 `meta` store (`getIdentity`/`putIdentity`) instead of the legacy DB. Explicit legacy opt-in imports verified events read-only. |
| **P15-07** medium | FIXED | Legacy v1 Here presence is verified with `verifyPacket` (signature, domain, header and coordinate/time bounds) before `PresenceBook.applySample`; spoofed/tampered Here packets are ignored. |
| **P15-12** medium | FIXED | Staged restore persists identity atomically to the v2 meta store; persistence failure throws, keeps the previous identity, resumes the outbox and surfaces the error to the UI. Volatile storage still swaps in-memory with the temporary/backup notice. Legacy non-staged `store.restore` now fails closed with an explicit staged-restore error; adapter/main fallback removed and tests updated to staged restore. |
| **P15-05** low | FIXED | `src/safety/moderation.js` visibility index is scope-aware: `hiddenByKey` is keyed by full scope key, `hiddenSubjects` contains only atlas-scoped hides, `isHidden(subjectId, scope|{scope})` evaluates atlas + active nation scope, and multiple reversals of one decision resolve deterministically. `src/safety/visibility.js` `projectItem`/view helpers accept a scope and check scoped keys without flattening nation hides globally. |

## Files changed

- Source: `src/store.js`, `src/sync/verify.js` (new), `src/sync/transport.js`, `src/sync/storage.js`, `src/sync/index.js`, `src/passport.js`, `src/safety/moderation.js`, `src/safety/visibility.js`, `src/ui/adapter.js`, `src/main.js`.
- Tests: `tests/regression/fw046-review-regressions.test.mjs` (all `todo` markers removed; added stored-invalid-row, legacy opt-in, P15-12 fault injection and v1/v2 `verifyPacket` tests), `tests/sync/store.test.mjs` (staged restore + v2 identity reload), `tests/governance/passport.test.mjs` (resume on successful commit), `tests/governance/governance.test.mjs` (scope-aware visibility assertions).
- DOX: `src/sync/AGENTS.md`, `src/safety/AGENTS.md`, `tests/regression/AGENTS.md`.
- Evidence: `evidence/P15/remediation/**` (`regression-tests.txt`, `npm-test.txt`, `all-node-tests.txt`, `local-gate.txt`, `v1-fixture-check.txt`, `isolated-build-check.txt`).
- Report: `reports/P15-remediation.md`.

## Verification (Node v22.23.4; no cargo/rustc; no browser)

| Check | Result | Evidence |
| --- | --- | --- |
| Targeted regression tests (`node --test tests/regression/*.test.mjs`) | **15 pass / 0 fail / 0 todo**, exit 0 | `evidence/P15/remediation/regression-tests.txt` |
| `npm test` (rules) | **11 pass / 0 fail**, exit 0 | `evidence/P15/remediation/npm-test.txt` |
| Full Node suite (rules, fixtures, v2, convergence, governance+passport, render, encounters, motion, sync, economy, progression, migrations, ui, browser-v2, regression) | **190 pass / 0 fail**, exit 0 (47.2 s) | `evidence/P15/remediation/all-node-tests.txt` |
| `bash tools/local-gate.sh` | **PASS** (FW-001; release remains NO-GO) | `evidence/P15/remediation/local-gate.txt` |
| v1 baseline fixture `sha256sum -c SHA256SUMS` | **56/56 OK**, exit 0 | `evidence/P15/remediation/v1-fixture-check.txt` |
| Isolated dry build (`FW_RELEASE=/tmp/...`) | Built 1,851,482 B standalone, `eval/new Function` count 0, P13 marker 2; repo `dist/`/`FreeWorld.html` unchanged | `evidence/P15/remediation/isolated-build-check.txt` |

## Remaining findings (not fixed in this task)

- **P15-08** high (BLOCKED): Rust v2/presence modules still uncompiled/unwired; requires permitted Rust/WASM toolchain and integration. `verifyPacket` provides browser-safe v2 canonical/signature verification, but the v1 engine/store rejects v2 packets on a v1 atlas domain until the v2 engine seam is wired.
- **P15-09** high: generated `dist/`, `FreeWorld.html`, `SHA256SUMS` and release manifest must be rebuilt/regenerated by release engineering after all fixes.
- **P15-10** high (NO-GO): admission/capacity envelope and bounded session maps remain open; public write access stays NO-GO pending P14/P16.
- **P15-11** low: host-map corrupt-primary/predecessor fallback and temp cleanup still open.
- **P15-13/14/15/16** low/info: notices/SBOM/advisory audit, CSP, shared docs/DOX ledger pass, and release-evidence hygiene remain for P16/owners.
- P15 original reports (`reports/P15.md`, `reports/P15.json`, `reports/security/**`) were left untouched per scope; the coordinator can merge these resolution notes into the ledger.

## Residual risks / notes

- Browser Playwright/WebCrypto runtime and live Freenet node remain UNTESTED here; Node WebCrypto/fake IndexedDB/mock contract only.
- v2 verification mirrors the frozen P02 codec bounds/canonical rules in browser-safe JS; Rust v2 remains the uncompiled authority and must be cross-checked after build.
- No release tier decision changes: still NO-GO.
