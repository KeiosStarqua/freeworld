# Strata release and rollback runbook

Scope: the browser-local **Strata Surface** visual style for World Storage v1
(ADR 0013). It is opt-in under **Settings → Graphics → Map style**; Original
remains the default. It is a visual-only change: no generator, contract WASM,
atlas, domain, packet, identity or Freenet storage changes.

Not in this release: true geometric terraces (`strata-terrace-1`, preview
only), a new contract/world profile, any migration of existing terrain edits,
or a performance/100-browser qualification claim.

## Authority

- For Keios sessions the root `AGENTS.md` standing auto-deploy rule applies:
  after the release checks below pass, commit and push first, then deploy to
  the local network node (`FW_PORT=7509`) without asking again.
- For anyone else, this runbook does not authorize publication: obtain
  explicit approval for target node, environment and scope first.
- The old acceptance decision record (`0013`) records no publication during
  the acceptance run; this runbook covers the separate release step.

## Preconditions and checks

Run from the repository root with Node 24 and pnpm. Use `hc`/`pueue` for
heavy steps per repository rules. Do not run two publish jobs at once.

```bash
git status --short                 # only this task's files; no conflicting job
pnpm typecheck
pnpm check:arch                    # 0 errors (pre-existing warnings allowed)
pnpm art:validate                  # catalog coverage, bounds, budgets
node --test tests/render/*.test.ts tests/world-storage/*.test.ts
node --test tests/runtime/*.test.ts tests/ui/*.test.ts tests/rules.test.ts
bash scripts/lab/netns.sh node scripts/art/network.ts            # 3 nodes, throttled stages
bash scripts/lab/netns.sh node scripts/art/network.ts --clients  # 100 client sockets
pnpm build                         # artifacts/web/{index.html,world.css,world.js,FreeWorld.html}
pnpm test:e2e                      # 11 Chromium baseline specs
node scripts/art/browser.ts        # standalone worker + style switch + WebGL loss evidence
```

Expected evidence destinations: `verification/evidence/strata-v1/` (checks,
artifacts hashes, gallery fixtures, browser JSON, network/client JSON,
report).

Contract artifacts must be byte-identical to the pre-change baseline. Compare:

```bash
sha256sum artifacts/wasm/*.wasm
```

Baseline hashes (2026-12-29, from `main` 55148aa) include:
`contract.wasm afa0034f…`, `engine.wasm a35ccf8c…`, `worldgen.wasm dba96d7b…`,
all `world-storage-*.wasm` unchanged, `worldchat.wasm b0666122…`,
`identity-vault*.wasm` unchanged. `verification/evidence/strata-v1/artifacts.sha256`
records the full list. If any contract/worldgen hash changes, stop: that is not
a visual-only release.

## Rebuild release metadata

```bash
node scripts/release/manifest.ts
bash scripts/release/update-checksums.sh
bash scripts/release/verify-release.sh       # must print RELEASE VERIFY: PASS
bash scripts/release/build-clean.sh          # two clean builds match repo artifacts
```

`gate-all.sh` remains an evidence-inventory NO-GO for the legacy release
candidate; it is not a blocker for this visual-only, explicitly scoped
strata deployment under the repository's standing deployment rule. Record
its result honestly in evidence rather than editing gates.

## Publish and verify live

```bash
FW_PORT=7509 bash scripts/freenet/publish.sh --network
```

Then verify from the live node, not from source assumptions:

1. Fetch the website sandbox page and `world.js`; compare SHA-256 with
   `artifacts/web/world.js`.
2. Confirm the baked constants match the shared default world:
   `worldId 9bce1b77…`, game domain `freeworld/v1/ws1-9bce1b77a739275f-e1`,
   key `9b9Sq3qCbwr5DWDkpaKDgrM8wojCVbHJSTPYa4CcKhka`, engine/game/worldgen
   hashes unchanged.
3. Confirm the published identifiers: website
   `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas
   `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`, World chat
   `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt` (unchanged).
4. Open a fresh solo page (or a hosted page) and check Settings → Graphics
   shows Original selected by default, Strata Surface toggles without console
   errors, and the world/terrain status updates.
5. Update `README.md`, `docs/architecture/overview.md` "Deployed runtime
   truth", `verification/README.md` and `verification/evidence/strata-v1/`
   with the served hash and identifiers, then commit the records.

## Rollback

- User-level rollback: **Settings → Graphics → Map style → Original** (or
  **Reset map graphics**). No world data, contracts or saves change; no
  migration/reversal is required.
- Release rollback: rebuild and republish the previous verified bundle from
  source (for example the commit before this feature) using the same publish
  and verification steps. Keep the previous artifact hashes in evidence.
- If a publish accidentally reports a different contract/world key or changes
  any canonical artifact hash, stop and investigate before continuing; do not
  force a publish or modify signing keys/state.
- True terraces or any canonical height change cannot roll back by style
  switch: they need a versioned profile and migration plan and are explicitly
  blocked from this release.

## Known limits to report with the release

- Full performance protocol (30 s warmup + 3×120 s) and 15-minute soak were
  not run on representative GPU hardware; available numbers are SwiftShader
  smoke fixtures only.
- The 100-identity Freenet run uses 100 Node WebSocket clients on 3 isolated
  nodes in one network namespace, not 100 simultaneous browsers or WAN nodes.
- Human visual review is still required before changing the default style.
- Existing gameplay limitations documented in `docs/architecture/overview.md`
  (shared default open world, multiplayer size pilots, legacy fallback, etc.)
  are unchanged.
