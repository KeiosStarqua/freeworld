# P14 hardware and environment profile

Captured by `hardwareProfile()` in `scripts/lab/cluster.mjs` for the P14 runs on
2026-12-27 (raw values also embedded in `fw-042.json`, `fw-043.json`, `fw044.json`).

| Field | Value |
| --- | --- |
| OS / kernel | Linux 7.0.0-34-generic x86-64, Ubuntu 26.04.1 LTS |
| CPU | AMD Ryzen 5 5500U with Radeon Graphics (12 logical CPUs visible) |
| Memory | 32,408,576,000 bytes total/assigned (cgroup `memory.max` not restrictive) |
| Node | v22.23.4 (project expects Node 24; same deviation recorded in P01/P13) |
| Freenet | 1.0.0 (commit 7907b3fce619, build 2026-12-25T15:21:59Z) |
| fdev | 0.3.344 |
| Playwright | false (`python3 -c 'import playwright'` fails; no browser/Chromium launched) |
| Network isolation | Linux user+network namespace (`unshare -Urn`), only loopback, `iptables` UDP filter; no public network |
| Rust toolchain | not used/invoked (no cargo/rustc/justrust); v2 contract WASM unavailable |
| Lab workload location | single host loopback, 3 Freenet node processes per rep, all clients in same harness process |

## Harness metadata correction note

An earlier `hardwareProfile()` probe tested `spawnSync` throwing rather than its exit
status and reported `playwright: true` and `lab_netns: false` in the first FW-042/FW-043
and FW-044 JSON snapshots. The probe is fixed in `scripts/lab/cluster.mjs` (checks exit
status and loopback-only addresses); the report metadata for those runs was corrected to
the actual values (`playwright: false`, `lab_netns: true`). No measured timing/metric
values were changed.
