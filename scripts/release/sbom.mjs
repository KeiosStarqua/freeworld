#!/usr/bin/env node
// Offline dependency inventory/SBOM from lockfiles and third-party notices.
// Not a vulnerability audit; no network calls.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const abs = (p) => path.join(root, p)
const sha256 = (p) =>
  crypto.createHash('sha256').update(fs.readFileSync(abs(p))).digest('hex')
const pkgLock = JSON.parse(fs.readFileSync(abs('package-lock.json'), 'utf8'))
const notices = fs.readFileSync(abs('third_party/NOTICES.txt'), 'utf8')
const noticeCrates = new Map()
for (const m of notices.matchAll(
  /^([A-Za-z0-9_-]+)-([0-9][^\s•]*)\s+•\s+(.+)$/gm,
)) {
  noticeCrates.set(`${m[1]}-${m[2]}`, m[3].trim())
}
const cargoLock = fs.readFileSync(abs('Cargo.lock'), 'utf8')
const cargo = []
for (const block of cargoLock.split('[[package]]').slice(1)) {
  const name = /^name = "([^"]+)"/m.exec(block)?.[1]
  const version = /^version = "([^"]+)"/m.exec(block)?.[1]
  if (!name || !version) continue
  const source = /^source = "([^"]+)"/m.exec(block)?.[1] || null
  const checksum = /^checksum = "([^"]+)"/m.exec(block)?.[1] || null
  cargo.push({
    name,
    version,
    source,
    checksum,
    noticeListed: source === null || noticeCrates.has(`${name}-${version}`),
    noticeLicense: noticeCrates.get(`${name}-${version}`) || null,
  })
}
const npm = Object.entries(pkgLock.packages || {})
  .filter(([p]) => p !== '')
  .map(([p, v]) => ({
    path: p,
    version: v.version || null,
    resolved: v.resolved || null,
    integrity: v.integrity || null,
    license: v.license || null,
    optional: !!v.optional,
    dev: !!v.dev,
  }))
const out = {
  schema: 'freeworld.sbom.inventory.v1',
  note: 'Offline lockfile/notice inventory only; advisory vulnerability audit was not run (offline BLOCKED).',
  generatedBy: 'scripts/release/sbom.mjs',
  locks: {
    'package-lock.json': sha256('package-lock.json'),
    'Cargo.lock': sha256('Cargo.lock'),
    'third_party/NOTICES.txt': sha256('third_party/NOTICES.txt'),
  },
  npm: {
    lockfileVersion: pkgLock.lockfileVersion,
    packageCount: npm.length,
    packages: npm,
  },
  cargo: {
    packageCount: cargo.length,
    missingNotices: cargo
      .filter((p) => !p.noticeListed)
      .map((p) => `${p.name}-${p.version}`),
    packages: cargo,
  },
}
const outPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : abs('verification/evidence/P16/sbom.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n')
console.log(
  `Wrote ${path.relative(root, outPath)} (npm ${npm.length}, cargo ${cargo.length}, missing notices ${out.cargo.missingNotices.length})`,
)
