# FreeWorld decision records

Status: Accepted · Owner: P00 · Date: 2026-12-27

These records freeze P00 release boundaries before P01+ implementation depends on them. A later change to any decision requires a new record and a matching update to `verification/reports/P00.json`, the build manifest, and affected tests.

| ID | Decision | Status |
| --- | --- | --- |
| [0001](0001-default-open.md) | Default Open release profile | Accepted |
| [0002](0002-conditional-stewarded.md) | Stewarded is conditional and opt-in | Accepted |
| [0003](0003-v1-compatibility.md) | Preserve v1 packets, domain and saves | Accepted |
| [0004](0004-one-economy-contract-per-atlas.md) | One economy contract per atlas | Accepted |
| [0005](0005-independent-presence.md) | Presence is independent of durable economy | Accepted |
| [0006](0006-immutable-game-rule-version.md) | Game rule versions are immutable | Accepted |
| [0007](0007-v2-saves-new-namespace.md) | v2 saves use a new namespace | Accepted |
| [0008](0008-opt-in-import.md) | Importing v1 data into v2 is opt-in | Accepted |
| [0009](0009-zero-automatic-public-deployment.md) | Zero automatic public deployment | Accepted |
| [0010](0010-open-rollback-vs-trusted-settlement.md) | Open rollback by default; trusted settlement only in Stewarded | Accepted |
| [0011](0011-polyglot-monorepo.md) | Polyglot monorepo with protocol-first boundaries | Accepted |
| [0012](0012-world-storage-v1.md) | Adopt World Storage Protocol v1 as a new world architecture | Accepted |
| [0013](0013-strata-surface.md) | Preserve canonical geography for Strata Surface | Accepted |
| [0014](0014-canonical-gameplay-terrain.md) | Canonical WSv1 gameplay terrain, surface resources and contract-key caveat | Accepted |
| [0015](0015-gameplay-v1-epoch-migration.md) | Gameplay-v1 rules profile: epoch 2 and explicit migration | Accepted |
| [0016](0016-strata-terrace-profile.md) | Experimental `strata-terrace-1` canonical solo test-world profile | Accepted |
| [0017](0017-gameplay-v1-epoch3-rules.md) | Gameplay-v1 rules profile: epoch 3 for respawn, build costs, quests and book ABI | Accepted |
| [0018](0018-survival-combat-epoch4-rules.md) | Survival/combat rules profile: epoch 4 for healing, signed reach, gear-driven combat and encounter limits | Accepted |

Rollback fixture: `tests/fixtures/legacy/v1/` (read-only copy of the supplied v1 tree, 57 files, `SHA256SUMS` digest `e0391f6f4d8191b47a6e02dedc267822dca5d6aca97db64e4d7cfe3568eec0b2`). Verification log: `verification/evidence/P00/fixture-sha256-verify.txt`.
