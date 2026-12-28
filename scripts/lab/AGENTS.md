# scripts/lab/

## Purpose

P14 authorized private-network lab and capacity harness. Creates a disposable
isolated network namespace, starts three real `freenet` peers (A gateway, B/C
peers) with unique identities/directories/ports and private gateway config,
publishes the synthetic `bin/` atlas once at A, and runs FW-042..FW-044
scenarios with sanitized evidence only.

## Ownership

- `netns.sh` — runs a command inside a fresh unprivileged user+network
  namespace with `lo` up (no host/public network reachability).
- `cluster.mjs` — node lifecycle (spawn/wait/diagnostics/stop/cleanup),
  transport-key public derivation, peer topology verification, UDP iptables
  partition/heal, process RSS/CPU sampling, disk-byte accounting and fdev
  publish.
- `scenarios.mjs` — FW-042 topology/fetch and FW-043 partition race/restart
  runner; writes sanitized evidence to `verification/evidence/P14/` and summaries to
  `verification/reports/perf/`.
- `load.mjs` — FW-044 real WebSocket load profile (8 actors/3 nodes, presence
  vs no-presence, active/idle clients, staggered reconnects, closed-loop
  backpressure, safety stop) with raw sanitized NDJSON evidence.

## Local Contracts

- Never contact public bootstrap, public load targets or the internet; every
  node uses `--skip-load-from-network`, loopback-only addresses and an explicit
  private gateway or `--is-gateway`.
- Never copy node data, credentials, transport private keys, node KEK/cipher
  files or unsanitized logs into the repo. Evidence contains synthetic peer
  aliases, public roots, packet IDs, timings, byte/CPU/RSS/disk aggregates only.
- Disposable work directories live under `/tmp/opencode`; cleanup stops only
  processes spawned by this harness and verifies no descendants remain.
- Partition is implemented by dropping UDP between the target peer's network
  port and the other peers' network ports inside the isolated namespace
  (iptables INPUT/OUTPUT); heal deletes those exact rules. This is a real
  peer-link partition while clients keep local node access.
- Heavy/long runs go through pueue (`default` group); wrapper is
  `scripts/lab/netns.sh node scripts/lab/<script>.mjs ...`.

## Work Guidance

- Do not edit shared source modules, root docs, existing scripts or fixtures for
  lab work; report genuine product bugs in `verification/reports/P14.md`.
- If `unshare -Urn`/iptables is unavailable, fail loudly and mark peer cases
  BLOCKED rather than faking a single-node multi-socket run.

## Verification

- `scripts/lab/netns.sh node scripts/lab/scenarios.mjs --out verification/reports/perf --evidence verification/evidence/P14`
- `scripts/lab/netns.sh node scripts/lab/load.mjs --out verification/reports/perf --evidence verification/evidence/P14 --actors 8 --reps 3 --warmup 60 --steady 300 --recovery 60 --presence on --tag fw044`

## Child DOX Index

No child documents.
