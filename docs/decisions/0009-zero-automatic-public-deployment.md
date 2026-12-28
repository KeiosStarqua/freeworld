# 0009 · Zero automatic public deployment

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Publication makes the website and atlas publicly discoverable by key. The initial alpha was tested only on isolated local nodes; no public network test or publication is authorized by P00.

## Decision

- **Zero automatic public deployment.** No build, test, CI job, startup script or agent run publishes the site, atlas, release container or data to the public Freenet network, a public canary or any external host without separate explicit human authorization.
- `release_authorized` stays `false`; the default release decision is **NO-GO** for public tiers until P16 evidence and separate approvals exist.
- Local development/testing uses loopback and disposable local nodes with fixed non-public ports. Do not start public load tests, contact people or use real identities.
- `scripts/freenet/publish.sh --network` is a deliberate manual action only; never run it during P00–P15 work.
- Each release tier (local alpha, restricted cooperative pilot, public candidate, broad) gets its own pass report and decision. An internal pass never authorizes publication.
- P16 requires explicit separate approval for any canary/broad step and records it without secrets.

## Consequences

- P00 reports and local gate only verify local artifacts; they do not verify public rollout.
- All v2 scenarios remain UNTESTED until implemented and measured; no pass is inferred from v1 evidence or a plan.
- No live secrets, signing keys, node data or real player traces enter the repository or fixture.

## Evidence

`ROADMAP.json` (`release_authorized: false`), `START-HERE.md` gate table, and `verification/reports/P00.json`.
