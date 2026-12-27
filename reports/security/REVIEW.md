# FreeWorld release security review (P15 / FW-046..FW-048)

Status: **FAIL / NO-GO** · Owner: P15 independent review · Date: 2026-12-27
Candidate: uncommitted 0.2.0-proposed working tree on base `70ce519741548915ca8deeedb816ab230e33e67d`
Review mode: defensive code/config audit on synthetic fixtures only; no public network, real identities, external contact, publication, commits/staging, cargo/rustc or browser launch.

> This is an **agent review**, not an independent external security audit. FW-048 is UNTESTED and no external signoff exists.

## 1. Executive summary

The release candidate is **not releasable at any tier** as-is. The independent review found **16 open findings: 0 critical, 5 high, 5 medium, 5 low, 1 info** (machine ledger: `reports/security/issues.json`). Five high findings are release-blocking:

1. **P15-01** — `src/store.js` persists unauthenticated/invalid-signature packets before engine verification; one poison packet is stored durably, makes reload throw `Invalid signature`, and lets an invalid twin shadow a later valid signed packet with the same body. Reproduced (`P15-01`).
2. **P15-06** — `src/sync/transport.js` deduplicates packets by body hash before signature verification, dropping a valid signature if an invalid twin arrives first. Reproduced (`P15-06`).
3. **P15-08** — `rules/v2/**` and `rules/presence.rs` (35,308 LOC) are uncompiled/unwired; integration patches P04/P07–P11 are unapplied; `bin/engine.wasm` and `bin/contract.wasm` are still exact v1 baseline artifacts; P06+ durable actions/profiles are not in frozen `docs/protocol-v2.md` fixture version 1. JS mirrors are test scaffolding only (Rust tests/build BLOCKED in this environment).
4. **P15-09** — Generated outputs are stale: shipped `dist/world.js`/`FreeWorld.html` predate the reviewed P13 source (isolated build 1,840,523 B vs shipped 1,593,600 B; P13 marker 2 vs 0 occurrences); root `SHA256SUMS` has 20 mismatches; no `release-manifest.json`; `publish.sh` checks only the contract key string, not build provenance.
5. **P15-10** — No proven admission/capacity envelope: v1 append-only history/full replay has no compaction/admission, v2 open history/pending is unbounded, `MAX_DELTA_BYTES` is 64 MiB / 1,000,000 packets, full GET/JSON.parse is unbounded, and in-memory `seen`/`packetById` maps grow per session. **Public write access (canary/broad) is NO-GO**; P14 lab capacity results are not present.

Positive controls verified: traveler encryption format/validation/no-logging and staged-restore preservation on failure; export whitelist excluding presence/personal fields and private keys; import/size/schema bounds; separate v2 signing contexts and presence context; atomic host-map file mode/predecessor; v2 golden/permutation/fault-schedule JS tests; v1 fixture checksums; clean secret scan (no real keys, traveler files, node data or traces); isolated standalone build has no `eval`/`new Function` or external assets.

### Acceptance status

| Case | Requirement | Result | Evidence |
| --- | --- | --- | --- |
| **FW-046** pilot/both — credentials, permissions, replay, export separation | Zero unresolved critical or high findings on release candidate | **FAIL** — 5 high + 5 medium + 5 low open; positive controls pass but P15-01/06/08/09/10 unresolved | `reports/security/issues.json`, `evidence/P15/regression-tests.txt`, `evidence/P15/artifact-staleness.txt` |
| **FW-047** canary/both — admission, history limits, availability | Proven admission/capacity envelope **or** NO-GO for public write access | **PASS for NO-GO decision / capacity envelope BLOCKED** — written risk assessment below recommends NO-GO for public write access | Section 6, `issues.json` P15-10 |
| **FW-048** broad/both — external independent security review | Critical/high resolved, residual risks disclosed and accepted, review signoff + regression report | **UNTESTED / NOT DONE** — agent review only; no external reviewer contact/signoff; high findings unresolved | this report; no external signoff artifact |

## 2. Scope, method and environment

- **Inputs read:** `FreeWorld-Agent-Pack/prompts/P15.md` (incl. Shared implementation contract), root `AGENTS.md` and DOX chain (`reports/AGENTS.md`, `evidence/AGENTS.md`, `tests/AGENTS.md`, `docs/AGENTS.md`), `reports/P00`–`P13` (+ JSON; P13 follow-up/P09 re-run), `ROADMAP.json`, `acceptance.csv` FW-046..FW-048, `ARCHITECTURE.md`, `README.md`, `VERIFICATION.md`, `docs/decisions/**`, `docs/module-ownership.md`, `docs/dependency-ledger.md`, `docs/build-manifest.md`, `docs/protocol-v2.md`, and source/config/scripts/tests/locks/notices listed below.
- **Environment:** Linux x86-64, Node v22.23.4 (project expects Node 24), npm 10.9.9, Python 3.14.8, git HEAD `70ce519…`. No `cargo`/`rustc`/`justrust` invoked (`justrust` absent; local Rust builds prohibited). No Playwright/headless browser launched. No npm install/network/publication. Pueue default group used for the 175-test Node baseline (task 1438, 44.98 s) and isolated build (task 1439); raw logs in `evidence/P15/`.
- **Method:** data-path/trust-boundary walk; manual source audit of credentials/passport, store/sync/transport/outbox/presence, safety/moderation/import/export, UI rendering/escaping, host-map/atomic backup, build/publish scripts, protocol Rust/JS mirrors, dependency locks/notices; static artifact/hash/secret scans; existing Node regression suites; new regression reproductions under `tests/regression/`.
- **Limits / not run:** Rust native/contract/WASM compile and tests, v2 contract/fdev, browser Playwright/WebGL/IndexedDB/WebCrypto runtime, live local Freenet node (`npm run test:node`), host-map live run, P14 multi-node/partition/capacity lab, public network, real identities, external review, npm ci/audit. These remain BLOCKED/UNTESTED as marked.

## 3. Data paths and trust boundaries

```text
[Player/browser UI src/main.js]
   |  local actions/predictions (no durable authority)
   v
[Browser store src/store.js] <--- localStorage prefs/pos, IndexedDB v2 (packets/heads/outbox/journal), legacy v1 DB (auto-opened)
   |  sign (Ed25519 via WebCrypto src/core.js + traveler identity src/passport.js)
   |  verify/replay via WASM
   v
[rules/engine.wasm (v1 JSON ABI from rules/; shipped binary is v1 baseline, not rebuilt v2)]
                                   ^
                                   | signed packet replay (Rust authority)
[Freenet contract rules/contract.wasm] <-- update_state validates Ed25519; local node validates before storing
   ^  ws://127.0.0.1:7510 (loopback local node) / https/wss same-origin web container
   |  GET/SUBSCRIBE/UPDATE; notification state/delta JSON -> src/network.js openTransport -> DurableTransportClient
   v
[Local Freenet node] <-- peers replicate contract state (untrusted input; browser must still verify)
   |
[Host-map subscriber scripts/host-map.mjs] -> FreeWorld-<key>.json backup (0600, temp+fsync+rename, predecessor)
   |
[Operator tooling scripts/build|compile|publish] -> bin/ + dist/ + FreeWorld.html; publish.sh --network is manual explicit
   |
[Release evidence/reports] (sanitized only; no keys/traveler/node data)
```

**Trust assumptions:** local node may be honest but browser must not trust its state contents (architecture requires verifying every incoming packet even from a snapshot/peer); peers on an atlas are untrusted; host-map backup file is local operator data; traveler file is user-secret; operator node control API assumed loopback-only (not verified live); Stewarded operator is a trusted ordering party (P05 absent/unsupported by default) and never called network consensus; moderation/identity are not human-uniqueness/sybil-proof.

## 4. Sensitive operations and controls

| Sensitive operation | Identity | Authorization | Validated fields | Resource limit | Persistence | Rollback / audit evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Create/use player identity | WebCrypto Ed25519 keypair; traveler backup password (min 12 chars) | Local browser; owner holds key/passphrase | Backup: exact JSON keys, v1, canonical base64, salt 16B, IV 12B, ciphertext >=17B, <=4096 bytes, Ed25519 probe; passphrase min 12 | 4096-byte traveler file; staged claims <=1000 x 512 chars | Key in memory + legacy IndexedDB record (P15-04/P15-12); encrypted traveler file exported | Wrong pass/truncated preserves active identity/queue (`tests/governance/passport.test.mjs`, `P15-02` failure path); no passphrase recovery (user-held file only) |
| Staged restore | Traveler unwrap + explicit confirmation | User confirms new/current PK + outstanding claims | `stageRestore` metadata no key material; WeakMap holds key; `commitIdentity` atomicity required | claims bounded | Current commit writes legacy identity best-effort (P15-12) | On failure resumes outbox/keeps old identity (tested); **on success leaves outbox paused (P15-02, reproduced)** |
| Sign durable action/intent | Active Ed25519 key | Player key; game rules enforce costs/ownership | v1 exact array/body bounds 768B; v2 body 2048B, envelope 4096B, canonical JSON/NFC, strict schemas | v1 packet 768B; v2 envelope 4096B; route 64 steps | Durable v2 IDB transaction before local success; outbox | Outbox journal/rollback; v1 shadow/poison bug P15-01; Rust v2 authority uncompiled P15-08 |
| Receive/sync packets | Peer signature (Ed25519) | Any key may sign; valid signed intent still game-checked | **Gap:** store/transport hash/dedup before signature verification (P15-01/P15-06); v2 codec validates strict/canonical/signature but Rust uncompiled | Bounds per packet; no total/log/admission cap (P15-10); unbounded seen/packet maps | Unverified packet can persist/wedge local DB (P15-01) | Durable log is append-only; full replay; no compaction (documented Open limit) |
| Presence sample | Author key in separate signing context | Self only (one stream per key); v2 separate presence channel | v2 presence validates context/seq/realm/coords/facing/signature (JS tested); **v1 Here path accepts unsigned packets (P15-07)** | 512B body; coords ±72 tiles hundredths; stale 15s/1Hz sweep | Local in-memory book; last sample may persist in separate channel (disclosure); current browser uses local-only fallback unless transport injected | Opt-out/disclosure implemented; public pilot disabled without actorCapacityPolicy (`PresenceChannel.enabled`); no network retraction promise |
| Presence publish | Active identity | Local player; opt-out toggles | Quantized position/facing; realm regex; sequence | 512B; `MAX_SEQ` u32 max | LocalPresenceTransport in memory; no durable/economic read | No durable roots change; tested FW-013; production network presence not wired (docs stale P15-15) |
| Map export | Local player | Explicit UI action; sanitizer whitelist | `store.export` emits only `{domain,events}` excluding presence; `sanitizeMapExport` whitelists m/s + rejects `containsSensitiveData` patterns; events public (names/notes/trades/IDs) | Import 8MB; export no explicit cap (history-derived) | Local file download; no network | No private key/personal fields in export (control test); false-positive regex may block legitimate public text containing email/IP-like strings (residual) |
| Map import (solo/shared) | User; shared session attestation | UI adapter explicit confirm; **store API default confirmed=true (P15-03)** | `validateMapImport` size <=8MB/events <=200k/depth <=16/control chars/domain matches/lowercase sig; `map-import` events <=100k, 2048B m; atomic commit | 8MB / 100k–200k events; preview engine replay may be costly | v2 IDB commitImport atomic or nothing merged; shared adds outbox | Preview/confirm UI tested; auto legacy merge violates opt-in (P15-04) |
| Replay/merge | Rust v1 engine today; Rust v2 uncompiled | Rules engine only; deterministic ordering (BFS layer sort v1; depth,ID v2) | Bounded packet parse; v2 canonical/NFC/arity/bounds; rejected game actions retained with reason; malformed/unauth packets never mutate state **except bugs P15-01/06** | v1 history unbounded; v2 summaries <=3072B, deltas <=64MiB/1M packets, open pending unbounded | Append-only log; checkpoints/tombstones never evicted; Open history not bounded | JS v2 facts: FW-004..FW-010, 1,000 traces/faults; Rust tests unrun; integration patches missing (P15-08) |
| Moderation/membership | Scoped signed governance records (draft Rust) | Roles/permission matrix; invites bound to target/nation/policy revision; mod appointment valid at replay position | Bounded canonical record (moderation context), no replicated free text; JS validation exact fields/codes; client visibility index scope bug P15-05 | Body/report caps; open offer cap; sybil exposure recorded not removed | Draft records not in frozen protocol/fixture; local prefs excluded from replication | JS mirror tests 9/9; Rust uncompiled/unwired; no moderation service; no human uniqueness/sybil proof (disclosed) |
| Host-map backup | Local operator filesystem | Read-only subscriber; no signing key, no HTTP listener | `validateHostDomain` (v1 prefix only), `validateHostMap` domain/size/sig-format; engine verifies packets | m <=768 chars check; backup file read unbounded | 0600 temp+fsync+atomic rename, one predecessor | Control test passes; recovery only if primary missing, corrupt primary not recovered (P15-11) |
| Build/publish/release | Maintainer; fdev website key local | Manual `--network` flag; local guard rejects 7509; publish verifies contract id == bin/key and key in dist/world.js | Installer pinned v1.0.0 archives with sha256 + https; compile verifies WASM exports | n/a | Writes repo artifacts/keys outside project (~/.config/freenet/website-keys) | **No build provenance/manifest; stale dist/FreeWorld.html; 20 SHA256SUMS mismatches (P15-09)**; no auto publish tests found |
| Report/export local safety | Local user | Local only, no upload | Redacted default export (omits reporter/details), <=16KB report, detail <=280 chars, secret redaction | 16KB / 280 chars | Local only; no network path | Controls/gov tests pass; redaction regex heuristic only (residual) |
| Dependency supply chain | P00/P16 | Lockfiles; installer digests; no new deps added by P07-P13 | npm exact versions + sha512 integrity; Cargo.lock checksums; npm ls no problems; Rust manifest ranges rely on --locked | n/a | `package-lock.json`/`Cargo.lock` digests match P00 ledger; GPL/LGPL + crate source tarballs present | 18 Cargo.lock crates missing notices; no offline advisory audit/SBOM; Node 22 vs 24 (P15-13) |

## 5. Review findings summary

Full machine ledger with file/line, reproduction, impact, owner, retest and fix: `reports/security/issues.json`.

| ID | Severity | Status | Finding | Regression / evidence |
| --- | --- | --- | --- | --- |
| P15-01 | High | OPEN | Unauthenticated packet persisted before engine verification; reload brick + valid packet shadow | `tests/regression/...` P15-01 todo failure |
| P15-06 | High | OPEN | Transport dedup before signature verification drops valid signature twin | P15-06 todo failure |
| P15-08 | High | OPEN (BLOCKED verification) | Rust v2/presence 35,308 LOC uncompiled/unwired; shipped WASM is v1; protocol extensions not frozen | `evidence/P15/protocol-and-build-state.txt`, `VERIFICATION.md` |
| P15-09 | High | OPEN | Stale `dist/`/`FreeWorld.html` vs source; 20 SHA256SUMS mismatches; no manifest/provenance check in publish | `evidence/P15/artifact-staleness.txt`, `isolated-build-check.txt` |
| P15-10 | High | OPEN | No admission/capacity envelope; unbounded history/maps; 64MiB/1M delta bounds; public write NO-GO | `reports/P03.md`, `P04.md`, `ARCHITECTURE.md`, code refs |
| P15-02 | Medium | OPEN | Successful staged restore leaves outbox paused for session | P15-02 todo failure |
| P15-03 | Medium | OPEN | `store.import` defaults `confirmed=true` → shared publication without explicit store-API consent | P15-03 todo failure |
| P15-04 | Medium | OPEN | v2 session creates/writes v1 legacy DB and auto-merges legacy events (decisions 0007/0008) | P15-04 todo failure |
| P15-07 | Medium | OPEN | Legacy Here presence applied without signature verification (spoofing) | P15-07 todo failure |
| P15-12 | Medium | OPEN | Restore swallows identity persistence errors; legacy non-staged `store.restore` exported | static audit `src/store.js:802-851` |
| P15-05 | Low | OPEN | Nation-scoped moderation hide flattened globally in client visibility index | P15-05 todo failure |
| P15-11 | Low | OPEN | Host-map predecessor/corrupt-primary recovery + temp cleanup + unbounded parse | static audit + passing atomic control |
| P15-13 | Low | OPEN | Third-party notices missing 18/146 Cargo.lock crates + build-time npm dev deps; no offline advisory audit/SBOM | `evidence/P15/dependency-inventory.json` |
| P15-14 | Low | OPEN | No CSP shipped; standalone inline script needs hash/allowlist if added (no eval/new Function/external assets) | `evidence/P15/artifact-staleness.txt` |
| P15-15 | Low | OPEN | Shared docs/DOX/interface ledger stale after P06–P13; presence docs vs local-only fallback | `evidence/P15/protocol-and-build-state.txt` |
| P15-16 | Info | OPEN | Evidence machine paths/test-only passphrase literals; `.gitignore` missing key patterns; secret scan clean | `evidence/P15/secret-scan.txt` |

**Critical:** none found. **High unresolved:** 5 (P15-01, P15-06, P15-08, P15-09, P15-10). **No source modules were modified by P15**; no fixes applied, so retests are NOT_RUN and the `todo` regression reproductions remain failing. Positive controls pass in `tests/regression/review-controls.test.mjs`.

## 6. Risk assessment: admission, history limits and availability (FW-047)

**Decision: NO-GO for public write access (public canary and broad).** The candidate does not have a proven admission mechanism or resource/capacity envelope.

- **Admission:** Open has no server/ordering gate. The v1 contract rejects malformed/unsigned packets but admits every valid signed action into append-only state; there is no rate limit, cost/quota/token/PoW, actor cap, blocklist transport enforcement, or bounded per-key pending queue. Browser `presence` has an explicit public-pilot gate (`publicPilot && !actorCapacityPolicy -> disabled`, decision 0005), but durable writes have no equivalent capacity policy. v2 JS mirror validates packet bounds/canonicality only; Rust v2 admission/reducer is uncompiled. P05/Stewarded (optional operator ordering/admission) is absent (`services/steward`, `rules/v2/steward`, `tests/steward` do not exist); Stewarded controls are explicitly unsupported and never enabled by default.
- **History limits:** v1 is append-only with full-log replay and no checkpoint compaction/eviction/admission (ARCHITECTURE/README document this; P09 open history unlimited is explicitly unsupported). v2 cache/checkpoints accelerate projections but never evict open logs/tombstones; pending/orphan records are retained; snapshot revision is additive and Rust gzip codec/WASM memory budget is unimplemented/blocked. `MAX_DELTA_BYTES = 64 MiB` and `MAX_DELTA_PACKETS = 1,000,000` (rules/v2/sync.rs) exceed any browser/WASM memory envelope measured here; `MAX_IMPORT_BYTES` 8 MB / 100k–200k events and full state JSON parse/replay are large for mobile/constrained browsers.
- **Availability / DoS:** P15-01/P15-06 allow a single unauthenticated packet to persist and brick reload or shadow a valid action. Browser `DurableTransportClient.seen`, `store.packetById`/`durablePackets`, outbox/journal and legacy events grow without bound per session/world; periodic full GET reconciliation reads and parses entire contract state with no size cap; `rules/lib.rs` replay/view reconstructs full state. Hostile peers/strangers can add valid signed actions or junk envelopes; storage quotas/IndexedDB denial are handled visibly (temporary mode) for solo, but shared writes fail closed (safe) while existing durable data can fill storage.
- **Measurements available:** P01 Node synthetic 10,000 actions ~1.9–2.0 s reset/warm p95 (Node only, not browser/node/network); P03 2,000-record summary 2,435 B, worst-case empty-peer delta 916,326 B/2,000 packets (≤3072 B summary); P04 Node mock presence p95 ~1.2 ms / store outbox 100 queued; P12 Node render-prep p95 6.31 ms (no GPU/browser); P13 FW-041 scripted Node trace; **no P14 multi-node/partition/capacity report exists yet** and no browser/live Freenet node test ran. These do not establish a public-write capacity envelope.
- **Operational recommendation:** Keep Open local/private-pilot only under documented limits (small groups, separate atlas IDs, map backups, no valuable assets, no promise of bounded history). Do not open public writes/canary. Before any public canary: land P15-01/06 fixes, P14 lab results with measured admission/rate/quota/backpressure and resource ceilings for browser/node, public-pilot presence actor capacity policy if presence is enabled, bounded indexes/caches and demonstrated recovery within supported workload.

## 7. Residual risks (separate from issue ledger)

- **Fairness/censorship:** Open is hostless and non-final; late branches reorder provisional outcomes; any peer/relay can withhold data; Stewarded (if ever built/enabled) trusts an operator who can censor/equivocate. No consensus or finality.
- **Sybil/identity:** no human uniqueness, device fingerprint, CAPTCHA, account recovery or reputation; one actor can create many keys and atlases; P07 `sybil_honesty` explicitly records remaining exposure. Display names are non-unique; traveler/public keys are pseudonymous but public in signed history.
- **Privacy:** Signed history exposes public keys, names, notes, trades, homes, realms and all durable actions forever (append-only; deletion not promised). v1 Here presence may retain last sample in contract state; current browser presence fallback is local-only in memory (privacy-safe but docs mismatch; no network presence), while any future separate presence contract retains last sample until overwrite/expiry (disclosed). Local browser also retains last position in `localStorage` key `fw-pos-<pk>-<realm>` (not cleared by presence opt-out). Traveler file is encrypted; passphrase loss is unrecoverable; a compromised local machine/browser profile with key access can sign as the player. Moderation hide is visibility-only and does not erase peer historical bytes; current production has no moderation service.
- **Availability:** depends on peers retaining Freenet contract state; host-map is a local backup subscriber, not a network guarantee; mobile/GPU/physical-device performance untested; no browser/Playwright or live-node test ran here; stale artifacts must be rebuilt; browser storage can be denied (volatile mode).
- **Key management:** Only user-held encrypted traveler backup is recovery; no server-side key escrow. Website signing key is generated locally by fdev outside the repo; backup is operator responsibility. Operator private keys must never enter browser/repo/backup/CI (P05 absent; Stewarded operator defaults unsupported).
- **Release/candidate integrity:** Current tree includes 35k LOC unbuilt Rust and stale generated outputs; any release built from this state without clean rebuild/manifest could distribute unreviewed code. Do not infer v2 readiness from v1 baseline evidence or JS mirrors.
- **Supply chain:** offline environment prevented `npm ci`/audit/advisory scan/SBOM and Rust rebuild; lockfiles are pinned and match P00 digests, notices gap 18 Cargo.lock crates; Node 22 vs expected Node 24 deviation.
- **Host-map/backup:** predecessor recovery edge cases; v1-only domain validation; local backup can be lost/corrupted; no network storage guarantee.

## 8. GO / NO-GO recommendation by tier

| Tier | Profile | Recommendation | Rationale |
| --- | --- | --- | --- |
| **local** | Open (default) | **NO-GO** for this 0.2 release candidate | Unresolved high findings (P15-01/06 shared/mock local save poisoning; P15-08 uncompiled Rust v2; P15-09 stale artifacts/checksums) and no clean build/manifest. A read-only v1 baseline (`fixtures/v1-baseline/`, historical v1 evidence) remains available for rollback/local solo comparisons only; that is not a v2 release approval. |
| **pilot** | Open | **NO-GO** | FW-046 fails (zero unresolved critical/high required; 5 high open); Rust v2/WASM/contract unbuilt; browser Playwright/live local node not run; P13 UI relies on preview-only v2 paths; stale dist lacks P13 safety/restore controls; P14 capacity results absent. |
| **canary** | Open | **NO-GO** | FW-047: no proven admission/capacity envelope; unbounded history/state; public write access blocked; no P14 lab; P15-01/06/10 open; no external review. |
| **broad** | both | **NO-GO** | FW-048 external independent security review UNTESTED/not done; critical/high findings unresolved; residual risks not accepted by owner; no manifest/canary results. |
| **Stewarded** | optional | **N/A / NO-GO** | P05 service/reducer absent; Stewarded explicitly unsupported in UI/Open default; never enable silently. Needs separate if_stewarded work and its own review/gates before any tier. |

## 9. Rollback / next owner

- **Review artifacts rollback:** remove P15-created `reports/security/`, `tests/regression/`, `evidence/P15/`, `reports/P15.md`, `reports/P15.json` (and `reports/P15-integration.patch` if added). No source/shared files were modified; no generated artifact, fixture, key, node data or publication was touched. Preserve pre-existing user changes and all P00–P14 work.
- **Release rollback (P16):** keep v1 baseline fixture/client and both history branches; keep `release_authorized: false`; stop promotion; retain map/traveler exports and host-map backups; no deletion/revocation promise for replicated data.
- **Next owner:** P00 integration/coordinator for source fixes/integration patches and clean build; P04/P13/P07/P02/P16 for finding fixes; P14 for capacity/admission lab; P16 for manifest/artifact regeneration, docs/DOX pass and tier gate decisions; independent external security reviewer for FW-048 before any public/broad release.

## 10. Artifacts

- `reports/security/REVIEW.md` — this review.
- `reports/security/DATA-INVENTORY.md` — retained-data inventory.
- `reports/security/DEPENDENCY-INVENTORY.md` — dependency/provenance summary.
- `reports/security/issues.json` — machine-readable issue ledger (16 issues).
- `tests/regression/fw046-review-regressions.test.mjs` — 7 `todo` finding reproductions (P15-01..P15-07; P15-06 transport half).
- `tests/regression/review-controls.test.mjs` — 4 passing positive controls.
- `evidence/P15/` — `baseline-all-node-tests.txt`, `regression-tests.txt`, `isolated-build-check.txt`, `dependency-inventory.json`, `secret-scan.txt`, `artifact-staleness.txt`, `protocol-and-build-state.txt`, `environment.txt`, `commands.txt`, `local-gate.txt`, `v1-fixture-check.txt`.
