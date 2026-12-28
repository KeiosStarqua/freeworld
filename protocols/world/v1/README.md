# World protocol v1

v1 packets, domain, ordering and saves are frozen by `docs/decisions/0003-v1-compatibility.md`
and the immutable fixture `fixtures/v1-baseline/`. The authoritative v1
implementation remains `contracts/legacy-world/src/` and the live contract
artifacts under `artifacts/`; do not reinterpret old packets.
