# Known limitations and blockers — candidate 0.2.0-proposed

Date: 2026-12-27 · Owner: P16 release engineering · Basis: P00–P15 reports plus P16 checks

## Release blockers (why every tier is NO-GO)

1. **Rust v2/WASM not compiled (P15-08 high, BLOCKED)**: P07–P11 and P06 v2 modules
   (`economy`, `encounter`, `governance`, `motion`, `progression`, `snapshot`),
   `rules/presence.rs` and the JS mirror/client integration are wired in source
   (`rules/v2/mod.rs`, `rules/lib.rs`) but no Rust compiler/cargo/justrust/wasm target
   is permitted in this environment. `bin/engine.wasm` and `bin/contract.wasm` remain
   the preserved v1 baseline artifacts; no v2 contract, v2 WASM, v2 fdev key/profile
   release identity or Rust native/WASM tests exist. The JS mirrors remain test
   scaffolding, not Rust authority.
2. **No public admission/capacity envelope (P15-10 high, NO-GO)**: v1 history is
   append-only/unbounded with full replay; v2 open history/pending is unbounded; delta
   bounds (64 MiB / 1,000,000 packets) and in-memory `seen`/`packetById` maps are not a
   proven envelope. P14 measured only 8 synthetic actors on 3 peers on one host with the
   preserved v1 contract. Public write access (canary/broad) remains NO-GO.
3. **Independent security review and re-review gaps**: P15 agent review found 16 issues
   (5 high). P15 remediation fixed P15-01/02/03/04/05/06/07/12; P16 fixed P15-09 by
   rebuilding artifacts/checksums/manifest and fixed P15-15 docs/DOX; P15-08/10 remain
   open high; P15-11/13/14 remain open low; P15-16 partially addressed. FW-046 still
   FAILS (remaining high findings); external independent review FW-048 is UNTESTED
   (no human/external signoff, cannot be fabricated by an agent review).
4. **No browser/Playwright or live-node evidence for this candidate**: Playwright Python
   is absent; no browser/Chromium was launched; local Freenet node staging, restart
   restore, browser WebCrypto/IndexedDB/WebGL and mobile/physical-device checks were not
   run in P16. Browser/device and live-node items are UNTESTED/BLOCKED. No WAN test
   authorization exists (FW-045/FW-051 UNTESTED).

## Protocol / contract and data limits

- Frozen `docs/protocol-v2.md` fixture version 1 and `tests/fixtures/v2/` are unchanged;
  P06/P08/P10/P11 action semantics are proposed extensions requiring a new protocol/
  fixture revision, namespace/profile ID and contract identity before wire use.
- Stewarded (P05) is absent/disabled; controls explicitly unsupported; never enable
  silently or call it consensus. No ordering service, no receipts, no Stewarded economy.
- Open outcomes are provisional; late valid branches can reorder outcomes; no finality,
  human uniqueness/sybil proof, moderation service, key recovery or deletion/revocation
  of replicated history.
- Presence: v2 presence rules/source wired but uncompiled; browser uses local-only
  presence fallback unless a separate presence transport/contract is injected; network
  presence is not wired/proven; last local position may remain in localStorage.
- v1 list/history format has no checkpoint compaction; v2 checkpoints/caches do not
  evict open logs/tombstones. Snapshot/archive Rust authority is uncompiled; Node
  migration/restore tooling is smoke-tested CLI only, not production authority.

## Packaging / dependency / environment limits

- Node v22.23.4 is used (project baseline expects Node 24); `npm ci`/`npm audit` and
  online advisory audit were not run (offline); lockfiles match P00 digests. `esbuild`
  and `prettier` build/dev deps are not in third-party notices; 18 Cargo.lock crates
  lack notice entries (mostly platform-gated/optional/transitive; verify shipped closure
  on an actual Rust build). SBOM is generated from lockfiles in `evidence/P16/sbom.json`;
  advisory audit remains UNTESTED/BLOCKED.
- No CSP header/meta is shipped yet (P15-14); standalone HTML has no `eval`/`new Function`
  or external assets, but CSP requires browser verification (UNTESTED).
- P15-11 host-map corrupt-primary/predecessor edge cases remain open low.
- `fixtures/v1-baseline/` remains immutable; v1 baseline is rollback/reference only, not
  v2 release approval.
- Existing prior evidence files may contain machine-specific paths (P15-16 info);
  new P16 evidence is sanitized/relative. No real secrets were found.

## Demonstrated capacity (measured, narrow)

- P14 private lab on one host/3 real peers with preserved v1 contract: 8 synthetic
  actors, 0.1 durable/s + 0.5 presence/s per actor, 3 repetitions of 60 s warmup +
  300 s steady + 60 s recovery; warm local p95 max 8.88 ms, peer observation p95 max
  545.9 ms, fresh load p95 max 1142.2 ms, quiescent convergence max 628.1 ms, zero
  lost/rejected/divergent; FW-042/043/044 PASS in that scope.
- Maximum demonstrated player count: **8 synthetic actors (3 peers, single host,
  v1 compiled contract)**; **0 real human/browser/WAN players**; physical devices 0.
  This is not a public capacity claim.
