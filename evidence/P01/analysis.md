# P01 reproduction and baseline analysis

Generated: 2026-12-27T12:53:42.413Z
Environment: Linux 7.0.0-34-generic x64; Node v22.23.4; CPU AMD Ryzen 5 5500U with Radeon Graphics (12 cores)
Load: [1.89,2.06,2.25]; assigned RAM 32408576000 bytes

## Reed Landing (FW-002) and negative control (FW-003)

- counts: {"attempted":41,"valid":41,"rejected":0,"pending":0}
- state digest: `d543db74cc0b72aa17f63caca0115b8161c8c703f7ef01772cb790339a9b2e7d`
- outcome digest: `b2848eaf448e33a5ceb0cb2c3de04db794010afabee701f0c25f8703efb84d1e`
- inventory digest: `300cb9375ae8a28ca8d5ebbf95212db605f9c49c6c7278b3202e64f4620957ba`
- baseline passes: true; negative control fails: true

## Workloads (cold replay, nearest-rank p95)

| workload | size | attempted | valid | rejected | pending | timed n | p50 ms | p95 ms | wasm run p95 ms | commit p95 ms | status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| linear-name | 10 | 10 | 10 | 0 | 0 | 30 | 2.113 | 4.310 | 4.208 | 0.007 | passed |
| linear-name | 100 | 100 | 100 | 0 | 0 | 30 | 19.222 | 21.859 | 21.596 | 0.037 | passed |
| linear-name | 500 | 500 | 500 | 0 | 0 | 30 | 95.769 | 98.589 | 97.361 | 0.148 | passed |
| linear-name | 2000 | 2000 | 2000 | 0 | 0 | 30 | 383.642 | 393.646 | 389.192 | 0.616 | passed |
| linear-name | 10000 | 10000 | 10000 | 0 | 0 | 30 | 1936.014 | 1976.683 | 1953.604 | 7.959 | passed |
| branching-8 | 10 | 10 | 9 | 0 | 1 | 30 | 2.489 | 4.402 | 4.284 | 0.008 | passed |
| branching-8 | 100 | 100 | 83 | 16 | 1 | 30 | 19.531 | 22.231 | 21.912 | 0.032 | passed |
| branching-8 | 500 | 500 | 395 | 104 | 1 | 30 | 96.655 | 101.382 | 100.012 | 0.145 | passed |
| branching-8 | 2000 | 2000 | 1514 | 485 | 1 | 30 | 388.532 | 412.672 | 396.667 | 0.613 | passed |
| branching-8 | 10000 | 10000 | 7557 | 2442 | 1 | 30 | 1958.537 | 1999.621 | 1973.131 | 9.104 | passed |
| realistic-mix | 10 | 10 | 3 | 7 | 0 | 30 | 2.186 | 4.468 | 4.355 | 0.010 | passed |
| realistic-mix | 100 | 100 | 36 | 64 | 0 | 30 | 19.511 | 22.389 | 21.998 | 0.037 | passed |
| realistic-mix | 500 | 500 | 186 | 314 | 0 | 30 | 97.159 | 102.940 | 99.250 | 0.152 | passed |
| realistic-mix | 2000 | 2000 | 751 | 1249 | 0 | 30 | 386.483 | 396.224 | 391.333 | 0.603 | passed |
| realistic-mix | 10000 | 10000 | 3780 | 6220 | 0 | 30 | 1954.742 | 2023.705 | 1996.120 | 4.612 | passed |

Stage observability: signature checks, input decoding, ordering, reducer and serialization are inside `wasm_run_ms`; they are not separately observable through the JS ABI and are recorded as null, not invented.

Signature generation samples (separate, per case):
- linear-name size 10: 10 packets/trial, n=30, p95=0.061 ms/packet
- linear-name size 100: 100 packets/trial, n=30, p95=0.078 ms/packet
- linear-name size 500: 100 packets/trial, n=30, p95=0.073 ms/packet
- linear-name size 2000: 100 packets/trial, n=30, p95=0.080 ms/packet
- linear-name size 10000: 100 packets/trial, n=30, p95=0.097 ms/packet
- branching-8 size 10: 10 packets/trial, n=30, p95=0.070 ms/packet
- branching-8 size 100: 100 packets/trial, n=30, p95=0.065 ms/packet
- branching-8 size 500: 100 packets/trial, n=30, p95=0.062 ms/packet
- branching-8 size 2000: 100 packets/trial, n=30, p95=0.085 ms/packet
- branching-8 size 10000: 100 packets/trial, n=30, p95=0.086 ms/packet
- realistic-mix size 10: 10 packets/trial, n=30, p95=0.086 ms/packet
- realistic-mix size 100: 100 packets/trial, n=30, p95=0.079 ms/packet
- realistic-mix size 500: 100 packets/trial, n=30, p95=0.071 ms/packet
- realistic-mix size 2000: 100 packets/trial, n=30, p95=0.080 ms/packet
- realistic-mix size 10000: 100 packets/trial, n=30, p95=0.077 ms/packet

## Warm local action latency (2000 actions)

| workload | n | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| linear-name | 30 | 15.879 | 18.595 |
| branching-8 | 30 | 19.273 | 27.928 |
| realistic-mix | 30 | 17.613 | 20.300 |

Cold interactive load (realistic-mix 2000): n=30, p50=401.007 ms, p95=435.457 ms; scope: Node WASM instantiate+replay+commit; excludes browser DOM/WebGL draw (full browser cold load UNTESTED)

## Synthetic local 3-peer partition reconciliation

- converged: true; p95=2678.592 ms; target=60000 ms; synthetic local 3-engine partition; no live peers/network; live multi-peer partition UNTESTED

## Stream-only Here/presence tests (memory = Node harness only; excludes compositor and node)

| actors | mutations | bytes sent | bytes/mutation | event count | summary bytes | delta cold bytes | idle bytes | pages peak | peak RSS MB | work/mutation p95 ms | reconnect p95 ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 16 | 4822 | 301.4 | 1 | 16 | 300 | 0 | 18 | 57.9 | 7.644 | 10.345 |
| 8 | 32 | 9645 | 301.4 | 8 | 128 | 2408 | 0 | 18 | 61.7 | 1.584 | 10.011 |
| 32 | 128 | 38542 | 301.1 | 32 | 512 | 9595 | 0 | 20 | 67.7 | 1.869 | 15.110 |

## Proposed budgets (for P00 approval; not silently loosened)

| budget | target | measured | within target | scope |
| --- | ---: | ---: | --- | --- |
| warm_local_action_p95_ms | 50 | 20.300 | true | sign+try WASM+commit at realistic-mix 2000 actions, 8 actors, Node harness |
| presence_only_p95_ms | 2 | 1.584 | true | 8-actor Here stream, Node engine merge per presence mutation (stream-only, no durable base) |
| cold_interactive_load_ms | 3000 | 435.457 | true | Node fresh WASM instantiate+2000-action replay+commit; excludes browser DOM/WebGL draw |
| post_partition_reconciliation_ms | 60000 | 2678.592 | true | synthetic local 3-engine partition reconciliation, 2000 durable actions; no live node/network |

## Stop limits

- triggered: false; reason: none; last successful scale: {"workload":"linear-name","size":10000}; first failed scale: null
- limits: max trial 20000 ms, max wall 480000 ms, RSS limit 24306432000 bytes (75% assigned RAM)

## Raw evidence

- `bench.ndjson`: all raw samples (replay, signature, warm action, cold load, partition, workloads, negative control)
- `stream.ndjson`: raw stream/presence samples
- `summary.json`: machine-readable summary
- `workloads.json`: generated workload metadata and digests
- `reed-landing.json`, `negative-control.json`: FW-002/FW-003 results

