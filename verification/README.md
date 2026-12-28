# verification/

Archived verification records and release-gate inputs. Nothing here is source code.

- `acceptance/acceptance.csv` — acceptance scenarios per owner/tier/profile.
- `results/open.csv`, `results/stewarded.csv` — per-scenario result records.
- `evidence/P00…P17/` — raw sanitized logs and summaries (historical, append-only).
- `reports/` — task handoff reports and release decisions.

Gate commands:

```bash
bash tools/verification/local-gate.sh
python3 tools/verification/gate.py --profile open --tier local \
  --build "$(sha256sum artifacts/manifests/release-manifest.json | cut -d' ' -f1)" \
  --results verification/results/open.csv
bash scripts/release/gate-all.sh || true
```

Evidence paths in `results/*.csv` are relative to `verification/results/`
(e.g. `../evidence/P16/...`). Historical records retain the paths that were
current when they were authored.
