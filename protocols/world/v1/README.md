# World protocol v1

v1 packets, domain, ordering and saves are frozen by `docs/decisions/0003-v1-compatibility.md`
and the immutable fixture `tests/fixtures/legacy/v1/`. The authoritative v1
implementation remains `contracts/world/src/` and the live contract
artifacts under `artifacts/`; do not reinterpret old packets.
