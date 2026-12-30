#!/usr/bin/env node
// Deterministic release manifest for the FreeWorld candidate tree.
// Offline only: no network, no cargo/rustc, no publication.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const rel = (p) => path.relative(root, p).split(path.sep).join('/')
const abs = (p) => path.join(root, p)
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const fileDigest = (p) => {
  const buf = fs.readFileSync(abs(p))
  return { sha256: sha256(buf), bytes: buf.length }
}
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(abs(dir), { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (entry.isFile()) out.push(rel(abs(p)))
  }
  return out
}
const listDigest = (files) => {
  const text = files
    .slice()
    .sort()
    .map((p) => `${fileDigest(p).sha256}  ${p}`)
    .join('\n')
  return sha256(Buffer.from(text + '\n'))
}
const sourceFiles = [
  ...walk('apps'),
  ...walk('packages'),
  ...walk('contracts/world'),
  ...walk('contracts/world-chat'),
  ...walk('contracts/identity-vault'),
  ...walk('contracts/identity-vault-delegate'),
  ...walk('contracts/world-storage'),
  ...walk('contracts/presence'),
  ...walk('crates'),
  ...walk('content'),
  ...walk('examples'),
  'scripts/build/build.ts',
  'scripts/build/compile.sh',
  'scripts/build/compile-chat.sh',
  'scripts/build/compile-presence.sh',
  'scripts/build/compile-vault.sh',
  'scripts/build/compile-worldgen.sh',
  'scripts/build/compile-world-storage.sh',
  'scripts/build/compile-terrace.sh',
  'scripts/build/world-storage-fixtures.ts',
  ...walk('scripts/content'),
  'package.json',
  'pnpm-lock.yaml',
  'Cargo.toml',
  'Cargo.lock',
  'LICENSE',
  'third_party/NOTICES.txt',
  'tests/fixtures/reed-landing.v1.json',
  'tests/fixtures/reed-landing.expected.json',
  'protocols/world/v2/specification.md',
  'protocols/world-storage/v1/specification.md',
  'protocols/world-storage/v1/binary-codec.md',
  ...walk('tests/world-storage'),
  ...walk('tests/fixtures/world-storage'),
  'artifacts/genesis/atlas',
  'artifacts/wasm/engine.wasm',
  'artifacts/wasm/contract.wasm',
  'artifacts/wasm/identity-vault.wasm',
  'artifacts/wasm/identity-vault-delegate.wasm',
  'artifacts/keys/key',
  'artifacts/genesis/genesis.json',
  'tests/fixtures/legacy/v1/SHA256SUMS',
]
const artifactPaths = [
  'artifacts/web/FreeWorld.html',
  'artifacts/web/index.html',
  'artifacts/web/world.css',
  'artifacts/web/world.js',
  'artifacts/genesis/atlas',
  'artifacts/keys/key',
  'artifacts/wasm/engine.wasm',
  'artifacts/wasm/contract.wasm',
  'artifacts/wasm/identity-vault.wasm',
  'artifacts/wasm/identity-vault-delegate.wasm',
  'artifacts/wasm/worldgen.wasm',
  'artifacts/wasm/worldgen-terrace.wasm',
  'artifacts/wasm/world-storage-engine-terrace.wasm',
  'artifacts/wasm/world-storage-head.wasm',
  'artifacts/wasm/world-storage-epoch.wasm',
  'artifacts/wasm/world-storage-terrain.wasm',
  'artifacts/wasm/world-storage-entities.wasm',
  'artifacts/wasm/world-storage-manifest.wasm',
  'artifacts/wasm/world-storage-game.wasm',
  'artifacts/wasm/world-storage-engine.wasm',
  'artifacts/wasm/world-presence.wasm',
  'artifacts/genesis/genesis.json',
  'examples/Reed-Landing.json',
  'third_party/NOTICES.txt',
]
const artifacts = Object.fromEntries(
  artifactPaths.map((p) => [p, fileDigest(p)]),
)
const key = fs.readFileSync(abs('artifacts/keys/key'), 'utf8').trim()
const atlasBuffer = fs.readFileSync(abs('artifacts/genesis/atlas'))
const domain = atlasBuffer.toString('utf8')
if (!/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(key)) throw new Error('Invalid artifacts/keys/key')
if (atlasBuffer.length !== 24 || domain !== 'freeworld/v1/archipelago')
  throw new Error('Unexpected v1 atlas bytes')
const wasm = new WebAssembly.Module(fs.readFileSync(abs('artifacts/wasm/contract.wasm')))
const exported = WebAssembly.Module.exports(wasm).map((e) => e.name)
const requiredExports = [
  'validate_state',
  'update_state',
  'summarize_state',
  'get_state_delta',
]
for (const name of requiredExports)
  if (!exported.includes(name)) throw new Error(`Missing contract export ${name}`)
const notices = fs.readFileSync(abs('third_party/NOTICES.txt'), 'utf8')
const noticeCrates = new Set(
  [...notices.matchAll(/^\s*([A-Za-z0-9_-]+)-([0-9][^\s•]*)\s+•/gm)].map(
    (m) => `${m[1]}-${m[2]}`,
  ),
)
const cargoLock = fs.readFileSync(abs('Cargo.lock'), 'utf8')
const cargoPackages = [
  ...cargoLock.matchAll(
    /\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"(?:\nsource = "([^"]*)")?(?:\nchecksum = "([^"]*)")?/g,
  ),
].map((m) => ({
  name: m[1],
  version: m[2],
  source: m[3] || 'local',
  checksum: m[4] || null,
  noticeListed:
    m[3] === undefined ? true : noticeCrates.has(`${m[1]}-${m[2]}`),
}))
const pnpmLock = fs.readFileSync(abs('pnpm-lock.yaml'), 'utf8')
const pnpmBlock = /^packages:\n([\s\S]*?)^snapshots:/m.exec(pnpmLock)?.[1] || ''
const pnpmEntries: [string, { version: string | null; integrity: string | null }][] = []
for (const m of pnpmBlock.matchAll(/^\s+'?(.+?)'?:\n\s+resolution: \{integrity: (\S+)\}/gm)) {
  const at = m[1].lastIndexOf('@')
  pnpmEntries.push([m[1], { version: at > 0 ? m[1].slice(at + 1) : null, integrity: m[2] }])
}
const npmPackages = pnpmEntries
  .filter(([p]) => p !== '')
  .map(([p, v]) => ({
    path: p,
    version: v.version || null,
    resolved: v.resolved || null,
    integrity: v.integrity || null,
    license: v.license || null,
  }))
const manifest = {
  schema: 'freeworld.release-manifest.v1',
  releaseVersion: '0.2.0-proposed',
  baseVersion: '0.1.0',
  generatedAt: process.env.FW_RELEASE_DATE || '2026-12-27',
  builtBy:
    'P16 release engineering (offline clean JS bundle; Rust/WASM not rebuilt)',
  sourceCommit: '70ce519741548915ca8deeedb816ab230e33e67d',
  sourceState:
    'uncommitted candidate working tree based on sourceCommit; no commit/stage by P16',
  sourceDigest: listDigest(sourceFiles),
  strataCatalog: fileDigest('packages/renderer-three/src/procedural/catalog.json'),
  strataBiomes: fileDigest('packages/renderer-three/src/terrain/biomes.json'),
  profiles: {
    open: {
      default: true,
      status: 'release-candidate-not-authorized',
      packetDomain: domain,
      rulesVersion:
        'freeworld-rules/v1-baseline (v2 Rust modules wired but uncompiled)',
      v2FixtureVersion: 1,
      v2FixtureProfileId:
        '4059e75516776d6ca90516ae3ec371a9816cc1cfcc0cd2b6d1b892b687a650b3',
      v2Status: 'uncompiled-unreleased (JS mirror/fixtures only)',
      terrainVersion: 1,
      policy: 'Open hostless; provisional outcomes; no server',
    },
    stewarded: {
      default: false,
      enabled: false,
      status: 'unsupported (P05 disabled; no ordering service/contract)',
      policy: 'never enable silently; separate economy/trust assumption required',
    },
  },
  contract: {
    contractWasm: fileDigest('artifacts/wasm/contract.wasm'),
    browserWasm: fileDigest('artifacts/wasm/engine.wasm'),
    contractExports: requiredExports,
    contractExportsVerified: true,
    contractAllExports: exported,
    atlasId: key,
    atlasDomain: domain,
    atlasBytes: atlasBuffer.length,
    fdevVersion: '0.3.344',
    keyDerivation: 'fdev get-contract-id --code artifacts/wasm/contract.wasm --parameters artifacts/genesis/atlas',
    v2ContractBuilt: false,
    wasmProvenance:
      'unchanged v1 baseline artifacts (tests/fixtures/legacy/v1); v2 Rust/WASM build BLOCKED (no permitted toolchain)',
  },
  artifacts,
  locks: {
    'Cargo.lock': fileDigest('Cargo.lock'),
    'pnpm-lock.yaml': fileDigest('pnpm-lock.yaml'),
    'package.json': fileDigest('package.json'),
    'Cargo.toml': fileDigest('Cargo.toml'),
  },
  v1Baseline: {
    path: 'tests/fixtures/legacy/v1',
    fileCount: 57,
    sha256sums: fileDigest('tests/fixtures/legacy/v1/SHA256SUMS'),
    atlasId: '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3',
    domain: 'freeworld/v1/archipelago',
  },
  dependencies: {
    npmLockPackages: npmPackages.length,
    cargoLockPackages: cargoPackages.length,
    noticesCratesListed: noticeCrates.size,
    cargoPackagesMissingNotice: cargoPackages
      .filter((p) => !p.noticeListed)
      .map((p) => `${p.name}-${p.version}`),
    sbom: 'verification/evidence/P16/sbom.json',
    advisoryAudit: 'UNTESTED/BLOCKED (offline; npm audit/Cargo advisory unavailable)',
  },
  build: {
    node: process.version,
    npm: '10.9.9',
    python3: '3.14.8',
    esbuild: '0.28.2',
    rustToolchain: 'rustc 1.93.1 / cargo 1.93.1 version recorded only; not invoked',
    wasmTarget: 'wasm32-unknown-unknown (unverified; rustup absent)',
    freenet: '1.0.0 (7907b3fce619)',
    fdev: '0.3.344',
    commands: [
      'npm run build (scripts/build/build.ts, offline esbuild)',
      'scripts/release/build-clean.sh (two clean directories)',
      'scripts/release/update-checksums.sh',
      'node scripts/release/manifest.ts',
    ],
    reproducibility:
      'two clean JS builds matched byte-for-byte and matched repo artifacts/web/FreeWorld.html (verification/evidence/P16/build-clean.txt); contract/browser WASM are preserved v1 baseline and were not rebuilt',
    rustCompile: 'BLOCKED (cargo/rustc/justrust not permitted in this environment)',
  },
  tests: {
    auditLog: 'verification/evidence/P16/all-node-tests.txt',
    nodeResult:
      '192 pass / 0 fail (Node v22.23.4; includes P14 lab model tests; see verification/evidence/P16/all-node-tests.txt)',
    browser: 'UNTESTED/BLOCKED (Playwright missing)',
    rustNativeWasm: 'BLOCKED (no permitted Rust toolchain)',
  },
  releaseAuthorized: false,
  decisionPointer: 'verification/reports/release/DECISION.md',
  gate: {
    acceptance: 'verification/acceptance/acceptance.csv',
    resultsOpen: 'verification/results/open.csv',
    resultsStewarded: 'verification/results/stewarded.csv',
    tool: 'tools/verification/gate.py',
    decisions: {
      open: {
        local: 'NO-GO',
        pilot: 'NO-GO',
        canary: 'NO-GO',
        broad: 'NO-GO',
      },
      stewarded: {
        local: 'NO-GO',
        pilot: 'NO-GO',
        canary: 'NO-GO',
        broad: 'NO-GO',
      },
    },
  },
  checksumsFile: 'SHA256SUMS',
}
const outPath = abs('artifacts/manifests/release-manifest.json')
if (process.argv.includes('--check')) {
  if (!fs.existsSync(outPath)) {
    console.error('artifacts/manifests/release-manifest.json missing')
    process.exit(1)
  }
  const current = JSON.parse(fs.readFileSync(outPath, 'utf8'))
  if (JSON.stringify(current) !== JSON.stringify(manifest)) {
    console.error('artifacts/manifests/release-manifest.json differs from current candidate tree')
    for (const k of new Set([...Object.keys(current), ...Object.keys(manifest)]))
      if (JSON.stringify(current[k]) !== JSON.stringify(manifest[k]))
        console.error(`mismatch: ${k}`)
    process.exit(1)
  }
  console.log(
    `artifacts/manifests/release-manifest.json MATCH (sha256 ${sha256(fs.readFileSync(outPath))})`,
  )
  process.exit(0)
}
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n')
console.log(
  `Wrote artifacts/manifests/release-manifest.json (sha256 ${sha256(fs.readFileSync(outPath))})`,
)
