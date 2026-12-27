// Create an isolated contract instance without overwriting the shipped world.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createEngine } from '../src/core.js'
const [name, seed = '7351', rate = '1', water = '2', land = 'town'] =
  process.argv.slice(2)
if (!name || !/^[a-z0-9-]{1,24}$/.test(name))
  throw Error('Usage: npm run atlas -- my-name 7351 1 2 town')
const domain = ['freeworld/v1', name, seed, rate, water, land].join('/')
if (domain.length > 64) throw Error('Atlas parameters too long')
const engine = await createEngine(fs.readFileSync('bin/engine.wasm'), domain)
engine('reset')
const dest = 'atlases/' + name
fs.mkdirSync('atlases', { recursive: true })
fs.mkdirSync(dest)
fs.cpSync('bin', dest + '/bin', { recursive: true })
fs.writeFileSync(dest + '/bin/atlas', domain)
const id = execFileSync(fs.existsSync('.tools/fdev') ? '.tools/fdev' : 'fdev', [
  'get-contract-id',
  '--code',
  dest + '/bin/contract.wasm',
  '--parameters',
  dest + '/bin/atlas',
])
fs.writeFileSync(dest + '/bin/key', id)
process.env.FW_RELEASE = dest
await import('./build.mjs')
console.log('Local launcher: FW_RELEASE=' + dest + ' bash play-freenet.sh')
