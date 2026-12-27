# Release operations summary (candidate 0.2.0-proposed)

Status: NO-GO; no live publication authorized · Owner: release owner

Full operator procedure: `docs/runbooks/operator.md`. Key commands and boundaries:

```bash
bash scripts/release/build-clean.sh         # two clean JS builds; no Rust build
bash scripts/release/update-checksums.sh    # candidate SHA256SUMS
node scripts/release/manifest.mjs           # deterministic release-manifest.json
bash scripts/release/verify-release.sh      # offline checks only
bash scripts/release/gate-all.sh || true    # expected NO-GO for all tiers/profiles
```

- Build identity is `sha256sum release-manifest.json`; checksums cover the assembled
  candidate tree (excluding VCS/deps/input pack/secret/transient files and itself).
- `bin/engine.wasm`/`bin/contract.wasm` are preserved v1 baseline artifacts; `npm run
  compile` and Rust tests are BLOCKED here. Never fake a v2 WASM build.
- Local staging (disposable node on loopback, synthetic identities, two profiles,
  duplicate order, lost connection, export, restart, restore, old-client compatibility,
  failed-upgrade recovery, read-only subscriber) is specified in the operator runbook
  and was NOT run in P16 (**UNTESTED/BLOCKED**).
- `scripts/publish.sh --network` is manual and explicit; requires valid gate decision,
  explicit approval reference, verified manifest/checksums and clean secret hygiene.
  Never auto-publish, never expose node control ports, never migrate production saves.
- Backups: host-map read-only subscriber (`FW_PORT=<port> npm run host-map -- --once`),
  local `0600` atomic backup with predecessor; retain traveler/map exports.
- Incident/moderation: `docs/runbooks/incident-moderation.md` and
  `reports/P07-moderation-runbook.md`.
