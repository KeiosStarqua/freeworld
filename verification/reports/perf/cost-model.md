# P14 symbolic cost model (supervisor/day)

No user-provided prices were supplied. Measured quantities are multiplied by symbolic unit prices; replace with your own prices.

```
supervisor_cost_per_day = cpu_vcpu_hours * PRICE_VCPU_HOUR
                       + egress_gb * PRICE_EGRESS_GB
                       + storage_gb_three_nodes * PRICE_STORAGE_GB_MONTH / 30
```

Basis: `reports/perf/fw-044.json` -> `cost_model`. CPU/RSS from `/proc` samples, disk from disposable node directories (includes node DB/config/logs/secrets metadata only), egress from isolated netns loopback TX delta (peer UDP replication + all WebSocket clients/GET reads), extrapolated by `24 / run_duration_hours`. Low duty-cycle workload (0.1 durable/s + 0.5 presence/s per actor).

| Rep | Run hours | 3-node CPU s | CPU vCPU-hours / day (symbolic) | Peak node RSS GB | Storage GB / node (symbolic) | Storage GB 3 nodes (symbolic) | Loopback egress GB / day (symbolic) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.1169 | 112.1 | 6.392 | 0.1734 | 0.0023 | 0.0068 | 9.949 |
| 2 | 0.1167 | 121.8 | 6.955 | 0.1663 | 0.0023 | 0.0069 | 34.541 |
| 3 | 0.1169 | 139.9 | 7.979 | 0.1779 | 0.0022 | 0.0066 | 27.731 |

Notes:
- CPU-hours use summed CPU time of three Freenet node processes; harness process CPU is excluded (small, recorded separately in RSS fields).
- Peak RSS is per-node process RSS, not a memory reservation; 3 nodes were run on one 32 GB host.
- Egress is loopback bytes; scaling to WAN should add protocol/retransmission overhead and actual observer GET traffic used in deployment.
- Storage includes compile cache/node DB grown by 3 reps; a real supervisor/day needs retention/compaction policy (v2 v2 snapshots/archival still blocked).
- Pricing is intentionally symbolic (`PRICE_VCPU_HOUR`, `PRICE_EGRESS_GB`, `PRICE_STORAGE_GB_MONTH`); no currency claim is made.
