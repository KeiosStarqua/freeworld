#!/usr/bin/env node
// P09 migration CLI: dry-run, verify and explicit cutover for legacy v1 maps.
// Never writes the legacy file and never publishes or contacts a network.
import fs from 'node:fs'
import {
  dryRunMigration, cutoverMigration, verifyMigrationArtifacts,
} from './legacy-migration.mjs'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const opts = { _: [] }
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) {
      opts._.push(token)
      continue
    }
    const key = token.slice(2)
    if (['confirm-cutover', 'help'].includes(key)) {
      opts[key] = true
      continue
    }
    if (i + 1 >= rest.length) {
      opts[key] = true
      continue
    }
    opts[key] = rest[++i]
  }
  return { command, opts }
}

function readJsonOption(value, label) {
  if (value === undefined || value === true) return undefined
  if (fs.existsSync(value)) return JSON.parse(fs.readFileSync(value, 'utf8'))
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${label} must be a JSON file or JSON value`)
  }
}

function usage() {
  return {
    usage: 'node tools/migrate/migrate.mjs <dry-run|verify|cutover> ...',
    commands: {
      'dry-run': '--legacy <file> [--profile-type open|stewarded] [--namespace <ns>] [--source-release <s>] [--resolutions <json>]',
      verify: '--dir <migration-profile-dir> [--legacy <file>]',
      cutover: '--legacy <file> --out <dir> --confirm-cutover [--profile-type open|stewarded] [--namespace <ns>] [--resolutions <json>]',
    },
    safety: 'legacy file is read-only; v2 namespace only; opt-in local cutover; no public deployment',
  }
}

async function main() {
  const { command, opts } = parseArgs(process.argv.slice(2))
  if (!command || command === '--help' || opts.help) {
    process.stdout.write(JSON.stringify(usage(), null, 2) + '\n')
    return 0
  }
  if (command === 'dry-run') {
    if (!opts.legacy || opts.legacy === true) throw new Error('--legacy <file> is required')
    const result = await dryRunMigration({
      legacyFile: opts.legacy,
      profileType: opts['profile-type'] ?? 'open',
      atlasNamespace: opts.namespace,
      sourceRelease: opts['source-release'],
      resolutions: readJsonOption(opts.resolutions, '--resolutions'),
    })
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    return 0
  }
  if (command === 'verify') {
    if (!opts.dir || opts.dir === true) throw new Error('--dir <dir> is required')
    const result = verifyMigrationArtifacts(opts.dir, {
      legacyFile: opts.legacy && opts.legacy !== true ? opts.legacy : undefined,
    })
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    return 0
  }
  if (command === 'cutover') {
    if (!opts.legacy || opts.legacy === true) throw new Error('--legacy <file> is required')
    if (!opts.out || opts.out === true) throw new Error('--out <dir> is required')
    if (opts['confirm-cutover'] !== true) {
      const error = new Error('CONFIRM_REQUIRED: pass --confirm-cutover after reviewing the dry-run diff')
      error.code = 'CONFIRM_REQUIRED'
      throw error
    }
    const result = await cutoverMigration({
      legacyFile: opts.legacy,
      outDir: opts.out,
      profileType: opts['profile-type'] ?? 'open',
      atlasNamespace: opts.namespace,
      sourceRelease: opts['source-release'],
      resolutions: readJsonOption(opts.resolutions, '--resolutions'),
      confirmCutover: true,
    })
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    return 0
  }
  throw new Error(`Unknown command: ${command}`)
}

main().then((code) => {
  process.exitCode = code
}).catch((error) => {
  process.stderr.write(JSON.stringify({
    error: error.code ?? 'MIGRATION_ERROR',
    detail: error.message,
  }) + '\n')
  process.exitCode = 2
})
