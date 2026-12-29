# protocols/

Normative FreeWorld specifications. Implementations live elsewhere:

- `crates/` and `contracts/` — Rust implementations and Freenet contracts.
- `packages/` — JavaScript/TypeScript client SDK and renderer.
- `apps/` — applications built on the protocol.
- `docs/` — development and operations guides; `verification/` — evidence.

Current specifications:

- `world/v2/specification.md` — v2 signed protocol (P02 interface freeze) plus P03 sync format version 1. A v1 wire/spec freeze point is documented by `docs/decisions/0003-v1-compatibility.md` and the immutable `tests/fixtures/legacy/v1/`.
- `world-storage/v1/specification.md` — World Storage and Procedural Generation Protocol v1.
- `world-storage/v1/binary-codec.md` — frozen canonical binary encoding, merge order, summary/delta and generator ABI for implementation freeze 1.

Changes to normative wire shapes, action meanings or roots require a new
protocol/fixture version, namespace/profile ID and release manifest; see
`docs/AGENTS.md`.
