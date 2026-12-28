// A read-only Freenet subscriber. No HTTP listener and no private signing key.
// Validates the domain, omits presence, and persists durably via temp file +
// fsync + atomic rename with one good predecessor.
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from '../../packages/freenet-client/src/network.ts'
import { createEngine } from '../../packages/wasm-bindings/src/core.ts'
import {
  atomicWriteFile,
  recoverPredecessor,
} from '../../packages/world-client/src/sync/atomic-file.ts'
import {
  durableHostEvents,
  validateHostDomain,
  validateHostMap,
} from '../../packages/world-client/src/sync/map-file.ts'

const root = (process.env.FW_RELEASE || '.') + '/'
const domain = validateHostDomain(
  fs.readFileSync(root + 'artifacts/genesis/atlas', 'utf8'),
)
const key = fs.readFileSync(root + 'artifacts/keys/key', 'utf8').trim()
const port = Number(process.env.FW_PORT || 7510)
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Expected a local port')
const output = process.env.FW_BACKUP || 'FreeWorld-' + key + '.json'

const engine = await createEngine(
  fs.readFileSync(root + 'artifacts/wasm/engine.wasm'),
  domain,
)
let saved = '',
  broken = false,
  socket
function persist(events) {
  const verified = engine('merge', { events })
  const durable = durableHostEvents(verified.events)
  const next = JSON.stringify({ domain, events: durable })
  if (saved === next) return
  atomicWriteFile(output, next, { mode: 0o600, keepPredecessor: true })
  saved = next
  console.log(
    new Date().toISOString(),
    durable.length,
    'signed actions,',
    verified.view.game.history.length,
    'applied. Saved',
    output,
  )
}

recoverPredecessor(output)
if (fs.existsSync(output)) {
  const prior = JSON.parse(fs.readFileSync(output, 'utf8'))
  const priorEvents = validateHostMap(prior, domain)
  engine('reset', { events: durableHostEvents(priorEvents) })
} else {
  engine('reset')
}
console.log('Following atlas', key, 'through local port', port)
do {
  try {
    broken = false
    socket = await connect(
      'ws://127.0.0.1:' + port + '/v1/contract/command',
      key,
      persist,
      () => {
        broken = true
      },
    )
    if (process.argv.includes('--once')) {
      socket.close()
      process.exit(0)
    }
    while (!broken) {
      await sleep(15000)
      if (!broken) persist(await socket.pull())
    }
  } catch (e) {
    console.error(e.message)
    if (process.argv.includes('--once')) process.exit(1)
  } finally {
    socket?.close()
  }
  await sleep(5000)
} while (true)
