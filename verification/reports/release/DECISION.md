# FreeWorld release gate decision — 0.2.0-proposed candidate

**Date:** 2026-12-27 · **Decision owner:** P16 release engineering · **Release authorized: false**
**Candidate identity:** `release-manifest.json` SHA-256 `7f37cf99ef0dc4bafc6c29e582978d2ddfe15ed54a9249d336ddee104ae69e0d`
(`evidence/P16/release-gate.txt`; verify via `bash scripts/release/verify-release.sh`)

## Overall decision

| Tier | Profile | Technical eligibility | External authorization | Decision | Required evidence / gate count |
| --- | --- | --- | --- | --- | --- |
| local | Open | **NO-GO** | none/absent | **NO-GO** | 3/28 PASS; 25 BLOCKED/UNTESTED (`FW-004..` Rust/WASM, browser, FW-049 restore) |
| local | Stewarded | **NO-GO** | none/absent | **NO-GO** | 3/30 PASS; 27 BLOCKED/UNTESTED (incl. P05 absent FW-015/021) |
| pilot | Open | **NO-GO** | none/absent | **NO-GO** | 3/41 PASS; 38 BLOCKED/UNTESTED/FAIL (`FW-046` FAIL, `FW-050` UNTESTED) |
| pilot | Stewarded | **NO-GO** | none/absent | **NO-GO** | 3/45 PASS; 42 BLOCKED/UNTESTED/FAIL |
| canary | Open | **NO-GO** | **not requested/granted** | **NO-GO** | 4/44 PASS (FW-047 risk assessment); 40 BLOCKED/UNTESTED/FAIL (`FW-045`/`FW-051` UNTESTED) |
| canary | Stewarded | **NO-GO** | **not requested/granted** | **NO-GO** | 4/48 PASS; 44 BLOCKED/UNTESTED/FAIL |
| broad | Open | **NO-GO** | **not requested/granted** | **NO-GO** | 4/47 PASS; 43 BLOCKED/UNTESTED/FAIL (`FW-048`/`FW-052` UNTESTED) |
| broad | Stewarded | **NO-GO** | **not requested/granted** | **NO-GO** | 4/51 PASS; 47 BLOCKED/UNTESTED/FAIL |

The `tools/gate.py` evidence run returned `NO-GO` with exit 1 for all eight
profile/tier pairs (`evidence/P16/release-gate.txt`, `gate_all_rc=1`). Gate
counts are candidate-scoped: only P16-run, manifest-tied assertions are marked
PASS (FW-001 v1 fixture/local gate, FW-002/FW-003 Reed Landing v1 tests, and
FW-047's delivered public-write NO-GO risk assessment). Previous JS-mirror,
Node-mock, P14 v1-lab and P15 review findings remain listed as BLOCKED/
UNTESTED/FAIL in the results CSVs where candidate-native/WASM/browser/WAN/
approval/external-review evidence is missing.

## Gate-by-gate evidence

| Gate item | Status | Evidence |
| --- | --- | --- |
| Build identity / clean double build (JS) | **PASS** for JS artifacts; **BLOCKED** for Rust/WASM | `evidence/P16/build-clean.txt`: 2 clean builds byte-identical and match repo `dist/` + `FreeWorld.html`; `FreeWorld.html` 1,851,482 B `972c07d8…`, `dist/world.js` 1,833,277 B `99a24971…`; `bin/*.wasm` remain v1 baseline (not rebuilt) |
| Manifest / checksums / contract exports | **PASS** | `release-manifest.json`, `SHA256SUMS`, `evidence/P16/verify-release.txt`, `evidence/P16/v1-fixture-check.txt` (56/56 OK), `evidence/P16/local-gate.txt` (P00 local gate PASS, release NO-GO); contract exports verified and `fdev` key matches v1 baseline |
| Integration wiring | **PASS static / BLOCKED compile** | `evidence/P16/integration-patches.txt`, `evidence/P16/rust-static-check.txt`: modules wired, all mod re-exports resolve to pub items; no compiler/type/borrow verification |
| Node tests | **PASS (Node/JS only)** | `npm test` 11/11 (`evidence/P16/npm-test.txt`); Reed Landing 5/5 (`evidence/P16/reed-landing.txt`); full Node suite 192/192 (`evidence/P16/all-node-tests.txt`); not Rust/WASM or browser |
| FW-049 local both: build twice + restore after node restart | **BLOCKED** | Matching release identity + verified v1 exports achieved; restore-after-node-restart/live local node not run; Rust v2 not built (`evidence/P16/fw-049.txt`) |
| FW-050 pilot both: rollback after new writes | **UNTESTED** | Procedure only (`docs/runbooks/rollback-recovery.md`, `reports/release/ROLLBACK.md`, `evidence/P16/fw-050.txt`); no rehearsal run |
| FW-051 canary both: exact canary scope approval | **UNTESTED / NOT GRANTED** | Blank approval reference (`docs/runbooks/canary-approval.md`, `evidence/P16/fw-051.txt`); no approval exists |
| FW-052 broad both: canary results + broad decision | **UNTESTED / NO-GO** | No authorized canary run; no broad approval (`evidence/P16/fw-052.txt`) |
| FW-045 WAN pilot | **UNTESTED / NOT AUTHORIZED** | `reports/perf/fw-045.md`, `docs/runbooks/wan-test-ticket.md` |
| FW-046 security review | **FAIL (remaining high)** | P15 found 5 high; remediation fixed P15-01/06; P16 addressed P15-09 artifacts/manifest (requires re-review); P15-08 (uncompiled Rust v2) and P15-10 (admission/capacity) remain open high (`reports/P15-remediation.md`, `reports/security/REVIEW.md`) |
| FW-047 admission/history/availability | **PASS for delivered NO-GO risk assessment**; capacity envelope **BLOCKED** | `evidence/P16/public-write-risk-assessment.txt`, `reports/security/REVIEW.md` §6; public write NO-GO |
| FW-048 external independent security review | **UNTESTED / NOT DONE** | No external reviewer/signoff; agent review cannot substitute |
| Browser/Playwright/WebGL/IndexedDB/WebCrypto, physical devices | **UNTESTED/BLOCKED** | Playwright missing; no browser launched; P13 Node-level evidence only |
| Live local-node staging/restore/read-only subscriber | **UNTESTED/BLOCKED** | Operator runbook procedure only; no live node/publication run in P16 |
| Rust native/contract/WASM tests, `npm run compile`, v2 fdev | **BLOCKED** | No cargo/rustc/justrust permitted; only v1 baseline WASM artifacts exist |
| Stewarded/P05 | **N/A / unsupported** | P05 absent; controls explicitly unsupported; never enable silently |

## Unresolved risks (highest first)

1. **P15-08 (high):** 36,525 LOC of v2/presence Rust is wired in source but uncompiled/unrun; shipped WASM is v1; proposed P06/P08/P10/P11 actions are not in frozen protocol fixture version 1; no v2 contract/key/profile release identity. Any v2 behavior claim rests on JS mirrors only.
2. **P15-10 (high):** No admission/rate/quota/capacity envelope; unbounded Open history/full replay, large v2 delta/pending limits, unbounded in-memory session maps; public write access remains NO-GO.
3. **Missing runtime evidence for candidate:** browser/Playwright/WebCrypto/IndexedDB/WebGL, physical mobile, live local-node staging/restart/restore/old-client/failed-upgrade recovery, and WAN/lab re-runs against a built v2 artifact are all UNTESTED/BLOCKED. P14 lab results are v1-contract/single-host/8 synthetic actors only.
4. **Security review gaps:** FW-048 external independent review UNTESTED; P15-09 needs re-review after rebuild; P15-11/13/14 low items open (host-map recovery edge cases, 18 missing Cargo notices/build deps + offline advisory audit, no CSP); P15-16 prior evidence paths retained.
5. **Supply-chain/environment deviations:** Node v22.23.4 vs Node 24 baseline; npm ci/audit not run offline; locks unchanged; SBOM inventory generated but advisory audit blocked.
6. **Product/trust limits:** Open provisional outcomes, no finality/consensus/human-uniqueness, public append-only history without deletion/revocation, no key recovery, Stewarded unavailable; migration/rollback not rehearsed.

## Maximum demonstrated player count

**8 synthetic actors** on **3 real peers** in a single-host private network-namespace lab with the preserved **v1** compiled contract (P14 FW-044, 3 repetitions 60 s warmup/300 s steady/60 s recovery). **0 real human players, 0 browser clients, 0 WAN/multi-host participants, 0 physical mobile devices** were demonstrated for this candidate. This is not a capacity or public-scale claim.

## Next steps and owners

| Next step | Owner | Exit condition |
| --- | --- | --- |
| Build Rust v2/presence + contract/WASM for both profiles on permitted hosted/remote toolchain; fix compile errors | P00 + P02..P11 owners + release owner | Both feature builds, native tests, v2 fdev ID/key, contract exports/key verified; re-run vectors/roots vs JS mirrors; freeze any protocol revision/manifest |
| Resolve P15-10 admission/capacity limits; measure bounded capacity | P14 + P00/P02/P03/P04/P09 + P16 | Documented/enforced admission, rate/quota, bounded indexes/state, measured threshold for 1/8/16/32 levels + browser/node resource envelope |
| Re-run P14 lab against built v2 artifacts; browser/Playwright + local-node restore/rollback rehearsal | P13/P14/P16 follow-up | FW-042..044 on v2, FW-049 node restore trace, FW-050 rollback rehearsal report with retained branches/owner, browser checks |
| Re-review P15-09 rebuild/manifest and fix remaining P15-08/10/11/13/14; produce regression/retest report | P15/security reviewer + component owners | Issue ledger updated; no unresolved critical/high for FW-046 |
| Independent external security review | External reviewer (not an agent) + product owner | FW-048 signoff/regression report; residual risks disclosed/accepted |
| Explicit canary approval with exact scope/stop rules/build ID/time window | Human product/ops owner (not P16) | Completed approval reference in `docs/runbooks/canary-approval.md`; then authorized canary only |
| Re-run gate; broad-release decision only after canary results | Release owner + owners | All required rows PASS/matched for exact build/profile/tier; explicit separate broad approval (FW-052) |

## Authorization statement

No live publication, real identity, public load test, WAN canary or external
contact is authorized or was performed. `releaseAuthorized` is `false`. Any
external step requires a new explicit human approval reference in addition to
technical gate eligibility.
