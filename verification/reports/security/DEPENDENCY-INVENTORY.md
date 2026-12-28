# Dependency, provenance and notice inventory (P15)

Status: reviewed offline · Date: 2026-12-27 · Machine data: `evidence/P15/dependency-inventory.json`

## Lockfiles and pinned inputs

| Item | Value / state |
| --- | --- |
| `package-lock.json` (lockfileVersion 3) | sha256 `22c74802b7ac0cd55e9813b11146798ab361eb33312fc902d79b0d872dfd9d3e` (matches P00 ledger) |
| `Cargo.lock` | sha256 `75647d80f8157f64a2571d8ba1eaccd743fb8ce4d763a7f13abfb166d8113738` (matches P00 ledger) |
| `package.json` | sha256 `9c5f262dfcf8303a2ccdc28ca0006202d380a9b43fe0dd1a70158591e1ebc43e`; deps `@freenetorg/freenet-stdlib ^0.4.0`, `esbuild ^0.28.2`, `three ^0.188.0`, dev `prettier ^3.10.3`; root deps match lock |
| `Cargo.toml` | sha256 `f16c428b331737b865297f50ac175d91c07ba8be757822b02cb9e34e720866ae`; `serde 1`, `serde_json 1`, `hex 0.4`, `sha2 0.10`, `ed25519-dalek 2.2` (alloc default-features off), `freenet-stdlib =0.12.4` optional contract feature; no new crates added by P02–P13 |
| npm install state | 35 lock entries; all resolved from `https://registry.npmjs.org/`; all have sha512 integrity; `npm ls --all --json` no problems; installed top-level versions match lock (`three 0.188.0`, `esbuild 0.28.2`, `@freenetorg/freenet-stdlib 0.4.0`, `prettier 3.10.3`, plus transitive `bs58 6.0.0`, `base-x 5.0.1`, `flatbuffers 25.9.23`) |
| Cargo install state | 146 non-`freeworld` packages in `Cargo.lock`; every registry package has a checksum (`missingChecksum: []`); not compiled/audited offline |
| Runtime environment | Node v22.23.4 (README expects Node 24 — deviation), npm 10.9.9; `justrust`/`cargo`/`rustc` not invoked; Playwright Python missing |
| Build scripts | `npm run compile` uses `cargo build --locked --release --target wasm32-unknown-unknown` for browser and `--features contract` for contract; `scripts/build.mjs` bundles with installed esbuild (`--locked`/`npm ci` are the intended pinning path); no automatic publish |

**Unpinned/risk notes:** `package.json` and `Cargo.toml` use caret/range specs, so reproducibility relies on `package-lock.json` with `npm ci` and `Cargo.lock` with `--locked` (both lock digests match P00). `scripts/compile.sh` uses `--locked`; `scripts/build.mjs` does not check lock/source hashes itself (P16 manifest needed). No dependency vulnerability advisory database/SBOM was available offline; `npm ci`/`npm audit`/Cargo build could not be rerun here (**UNTESTED/BLOCKED**). No new dependency was added by P02–P13; Rust v2 modules use existing crates.

## Third-party artifacts and notices

| Artifact | Value / state |
| --- | --- |
| `third_party/NOTICES.txt` | 274,824 bytes; 128 crate `name-version • license` entries plus license texts; bundled JS runtime notices for `three` (MIT), `bs58` (MIT), `base-x` (MIT), `flatbuffers` (Apache-2.0), `@freenetorg/freenet-stdlib` (MIT+Apache-2.0) |
| License texts | `third_party/GPL-3` and `LGPL-3` present (>30 KB / >7 KB checks); `LICENSE` MIT for FreeWorld; `freenet-stdlib-0.12.4` and `freenet-macros-0.3.2` are LGPL-3.0-only and their source `.crate` tarballs are included for inspection/relinking |
| Crate tarballs | `third_party/freenet-stdlib-0.12.4.crate` sha256 `c22b0c29…` (matches Cargo.lock checksum); `freenet-macros-0.3.2.crate` sha256 `033a1d7a…` (matches Cargo.lock checksum); both contain `Cargo.toml` and source entries (`tar -tzf` verified; 49 / 8 entries) |
| Missing from NOTICES | **18 of 146** Cargo.lock non-freeworld packages are not named in `NOTICES.txt`: `android_system_properties-0.1.7`, `core-foundation-sys-0.8.7`, `fiat-crypto-0.2.9`, `iana-time-zone-haiku-0.1.2`, `jiff-static-0.2.46`, `jiff-static-1.1.1`, `libc-0.2.192`, `portable-atomic-1.15.0`, `portable-atomic-util-0.2.8`, `tokio-1.55.0`, `valuable-0.1.1`, `windows-core-0.62.2`, `windows-implement-0.60.2`, `windows-interface-0.59.3`, `windows-link-0.2.1`, `windows-result-0.4.1`, `windows-strings-0.5.1`, `windows-sys-0.61.2`. Most are platform-gated/optional/transitive for non-wasm targets; verify actual linked closure on a permitted clean build and include notices if shipped. Build/dev-only `esbuild` and `prettier` are not in NOTICES (not bundled into app code); mention if source pack notices claim covers all tooling |
| Installer artifacts | `scripts/install-tools-linux.sh` downloads pinned Freenet v1.0.0 `freenet`/`fdev` Linux musl archives over HTTPS with pinned sha256 digests, extracts only the two binaries into project `.tools/`, no root/system changes; no GPG signature check; no auto-publish |
| Release hashes / manifest | Root `SHA256SUMS` has 36 OK / 20 FAILED vs current tree (source/doc edits since v1 baseline); `fixtures/v1-baseline/SHA256SUMS` 56/56 OK; no `release-manifest.json`; shipped `dist/FreeWorld.html` stale (P15-09) |

## Findings

- **P15-13 (Low):** notice coverage gap for 18 Cargo.lock crates + build-time dev deps; no offline advisory/SBOM; Node 22 vs 24 deviation.
- **P15-09 (High):** no manifest/checksum-verified provenance binding source, lockfiles, WASM, dist and standalone HTML; stale generated artifacts.
- **P15-08 (High):** Rust v2 unbuilt/unwired; shipped WASM hashes equal v1 baseline (`engine a35ccf8c…`, `contract afa0034f…`), so no v2 contract/dependency build evidence exists.
