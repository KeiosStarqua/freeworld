# 0003 · Preserve v1 packets, domain and saves

Status: Accepted · Owner: P00 · Date: 2026-12-27

## Context

Shipped FreeWorld 0.1.0 uses literal domain `freeworld/v1/archipelago`, a JSON message signed with Ed25519, and a 16-byte ID rendered as 32 lowercase hex characters. Its atlas ID is `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`.

## Decision

- **Keep v1 read, export, solo and trusted restore working.** Do not reinterpret old packets.
- Preserve the v1 engine and artifacts byte-for-byte in `tests/fixtures/legacy/v1/`. On v1 packet import, always run the preserved v1 engine.
- v1 `artifacts/genesis/atlas` is the literal 24 bytes `freeworld/v1/archipelago` with **no trailing newline** (`sha256 d76e07f5db0fa9fef027dc5bb8fabdeb7d9837dd162dc89bb60101645ce10227`).
- Changes to action meaning require a new domain, a new release manifest and a new game contract ID. Never edit v1 action semantics in place.
- Do not silently upgrade a v1 Open save; v2 saves live in a new namespace and v1 import is opt-in (records 0007–0008).

## Immutable input reference

| Item | Value |
| --- | --- |
| Reference tree | `FreeWorld-Agent-Pack/FreeWorld/` (57 files) |
| Rollback fixture | `tests/fixtures/legacy/v1/` (read-only copy, 57 files) |
| `SHA256SUMS` digest | `e0391f6f4d8191b47a6e02dedc267822dca5d6aca97db64e4d7cfe3568eec0b2` |
| Checksum result | 56 listed files OK, exit 0; fixture file count 57 |
| Archive hash named by pack | `991704a70f64606cdbbec47732e2f4c372ede3fcb35145a0d122b99228d4c52b` (archive bytes not present in workspace; validated extracted tree instead) |
| Atlas ID | `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` |
| v1 domain | `freeworld/v1/archipelago` |
| contract.wasm | `afa0034f91836b427f554ad6f960376caf883c24a2059ea32e356c4c6e2e9df2` |
| engine.wasm | `a35ccf8c85ae1de9e768a8a5391d615f504b42a7a03bcfb6ab29cf23970801a2` |

## Evidence

`verification/evidence/P00/fixture-sha256-verify.txt`, `verification/evidence/P00/v1-verification.txt`, and `bash tools/verification/local-gate.sh`.
