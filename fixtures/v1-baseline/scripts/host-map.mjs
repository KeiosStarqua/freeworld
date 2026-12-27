// A read-only Freenet subscriber. No HTTP listener and no private signing key.
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from '../src/network.js'
import { createEngine } from '../src/core.js'
const root = (process.env.FW_RELEASE || '.') + '/bin/'
const domain = fs.readFileSync(root + 'atlas', 'utf8')
const key = fs.readFileSync(root + 'key', 'utf8').trim()
const port = Number(process.env.FW_PORT || 7510)
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Expected a local port')
const output = process.env.FW_BACKUP || 'FreeWorld-' + key + '.json'
const engine = await createEngine(fs.readFileSync(root + 'engine.wasm'), domain)
let saved = '',
  broken = false,
  socket
function persist(events) {
  const verified = engine('merge', { events })
  const durable = verified.events.filter(
    (p) => !Object.hasOwn(JSON.parse(p.m)[4], 'Here'),
  )
  const next = JSON.stringify({ domain, events: durable })
  if (saved === next) return
  fs.writeFileSync(output + '.tmp', next, { mode: 0o600 })
  fs.renameSync(output + '.tmp', output)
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
if (fs.existsSync(output)) {
  const prior = JSON.parse(fs.readFileSync(output, 'utf8'))
  if (prior.domain !== domain || !Array.isArray(prior.events))
    throw Error('Choose a different FW_BACKUP filename')
  engine('reset', { events: prior.events })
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
