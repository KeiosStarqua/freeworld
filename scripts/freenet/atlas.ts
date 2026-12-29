// Create an isolated contract instance without overwriting the shipped world.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createEngine } from '../../packages/wasm-bindings/src/core.ts'
const [name, seed = '7351', rate = '1', water = '2', land = 'town'] =
  process.argv.slice(2)
if (!name || !/^[a-z0-9-]{1,24}$/.test(name))
  throw Error('Usage: npm run atlas -- my-name 7351 1 2 town')
const domain = ['freeworld/v1', name, seed, rate, water, land].join('/')
if (domain.length > 64) throw Error('Atlas parameters too long')
const engine = await createEngine(
  fs.readFileSync('artifacts/wasm/engine.wasm'),
  domain,
)
engine('reset')
const dest = 'atlases/' + name
fs.mkdirSync('atlases', { recursive: true })
fs.mkdirSync(dest)
fs.cpSync('artifacts', dest + '/artifacts', {
  recursive: true,
  filter: (src) => !src.startsWith('artifacts/web') && !src.startsWith('artifacts/manifests') && !src.startsWith('artifacts/release'),
})
fs.writeFileSync(dest + '/artifacts/genesis/atlas', domain)
const id = execFileSync(fs.existsSync('.tools/fdev') ? '.tools/fdev' : 'fdev', [
  'get-contract-id',
  '--code',
  dest + '/artifacts/wasm/contract.wasm',
  '--parameters',
  dest + '/artifacts/genesis/atlas',
])
fs.writeFileSync(dest + '/artifacts/keys/key', id)
process.env.FW_RELEASE = dest
await import('../build/build.ts')
console.log('Local launcher: FW_RELEASE=' + dest + ' bash scripts/freenet/play-freenet.sh')
