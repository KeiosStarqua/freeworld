# WAN / pilot test ticket (FW-045 · FW-051 template)

Status: **DRAFT — NOT APPROVED / UNTESTED** · Ticket reference: `TBD` (blank until issued)

No WAN test, public canary or internet load is authorized by this template or by any
local/lab result. Keep stress testing confined to a private multi-host lab. A private
lab, a low-volume public canary and broad publication are distinct approvals.

| Field | Required entry | Current draft |
| --- | --- | --- |
| Tier / scope | private multi-host lab · low-volume public canary · broad | undecided |
| Profile | `open` (default) · `stewarded` (needs P05, unsupported) | open only |
| Build identity | `sha256sum artifacts/manifests/release-manifest.json` + `SHA256SUMS` digest | fill from current manifest |
| Participants | named owners/reviewers (no secrets) | TBD |
| Machines/hosts | owned hosts, isolated node dirs/ports, network topology | TBD |
| Time window | start/end timestamp + timezone | TBD |
| Data class | synthetic identities/atlas only; no real traveler/save/private data | synthetic only |
| Permitted actions | explicit allowlist (read/subscribe/publish test notes/trades) | TBD |
| Spend ceiling | maximum credits/items/resources or synthetic budget | TBD |
| Stop rules | corruption, exposure, divergent roots, capacity threshold, unsupported node, time/budget cap | fill explicit thresholds |
| Backup owner | named owner for exports/host-map backups and rollback | TBD |
| Public visibility | whether site/atlas is publicly discoverable; website vs contract ID | TBD |
| Escalation contact | owner/on-call channel (no secrets in ticket) | TBD |
| Approval reference | explicit separate approval document/ID/date/signatory | **blank — absent** |
| Rollback plan | stop promotion, preserve histories, restore previous trusted UI | `docs/runbooks/rollback-recovery.md` |

## Preconditions before requesting approval

1. Gate decision is GO for the exact tier/profile/build from a real gate run, not just
   a plan.
2. Rust v2/WASM build is available for the intended profile (currently **BLOCKED**);
   contract exports and derived key verified; `artifacts/manifests/release-manifest.json` matches tree.
3. P15 high findings resolved/re-reviewed (currently P15-08/P15-10 remain open; P15-09
   addressed by P16 rebuild/manifest but requires re-review).
4. Named hosts/participants, sanitized evidence collection, cleanup and stop procedure
   agreed; no production saves, no real identities, no node control ports exposed.
5. For any canary: see `docs/runbooks/canary-approval.md` for the exact-scope checklist.

Approval record (to be completed only by the authorized human owner; keep blank until
actually granted):

- Approval reference: `________________`
- Approved build (manifest SHA-256): `________________`
- Approved time window: `________________`
- Signatory/date: `________________`

Absent approval means all external steps remain **UNTESTED / NOT AUTHORIZED**.
