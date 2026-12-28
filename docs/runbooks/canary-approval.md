# Canary scope approval checklist (FW-051)

Status: **NO APPROVAL RECORDED** · Decision: **NO-GO** for this candidate

A canary requires an explicit, separate human approval in addition to technical
eligibility. This file records the checklist and blank approval fields; do not fill
them unless the authorized owner actually approves.

- [ ] Gate `tools/verification/gate.py --profile open --tier canary --build <manifest-sha> --results verification/results/open.csv`
  returns `EVIDENCE COMPLETE — HUMAN REVIEW REQUIRED` (not currently reachable; NO-GO).
- [ ] Current build ID (`sha256sum artifacts/manifests/release-manifest.json`): `________________`
- [ ] Unique, empty synthetic atlas; disposable synthetic identity only.
- [ ] Exact scope: allowed hosts, ports, website name and atlas contract ID recorded
  separately (website identifier differs from data contract ID).
- [ ] Origin/address mapping confirmed from each authorized host.
- [ ] Tests: one signed note, one legal trade, reconnect, read-only recovery.
- [ ] Capacity/resource alerts and stop thresholds recorded.
- [ ] Stop rules: data corruption, content exposure, divergent roots, unsupported node
  behavior, resource threshold breach, time-window expiry.
- [ ] Recovery contact and backup owner named; sanitized evidence path agreed.
- [ ] Explicit approval reference, signatory, date and time window: `________________`
- [ ] No production saves migrated; no node control ports exposed; no sensitive content.
- [ ] Rollback plan (`docs/runbooks/rollback-recovery.md`) rehearsed/understood.

Without the completed approval reference and a valid gate decision, the canary is
**UNTESTED / NOT AUTHORIZED** and remains NO-GO. Broad release (FW-052) additionally
requires completed canary results with no unexplained divergence, owners' separate
approval, external independent security review (FW-048), and physical mobile checks
where claimed.
