// CLI: regenerate a deterministic workload from fixed test vectors.
// Usage: node tests/fixtures/generate.mjs <kind> <size> [--packets]
import { generateWorkload, WORKLOAD_KINDS } from './workloads.mjs'

const [kind, sizeArg, flag] = process.argv.slice(2)
if (!WORKLOAD_KINDS.includes(kind) || !sizeArg) {
  console.error(`usage: node tests/fixtures/generate.mjs <${WORKLOAD_KINDS.join('|')}> <size> [--packets]`)
  process.exit(2)
}
const size = Number(sizeArg)
const workload = await generateWorkload(kind, size)
const output = {
  kind: workload.kind,
  size: workload.size,
  domain: workload.domain,
  seed: workload.seed,
  synthetic: true,
  eventCount: workload.events.length,
  eventsDigest: workload.eventsDigest,
  actors: workload.actors,
  meta: workload.meta,
}
if (flag === '--packets') output.events = workload.events
console.log(JSON.stringify(output, null, 2))
