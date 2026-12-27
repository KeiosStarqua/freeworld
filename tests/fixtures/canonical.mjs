import crypto from 'node:crypto'

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key])
    return out
  }
  return value
}

export const canonicalJson = (value) => JSON.stringify(canonicalize(value))

export function sha256Hex(value) {
  const data = typeof value === 'string' ? value : Buffer.from(value)
  return crypto.createHash('sha256').update(data).digest('hex')
}

export function projectionDigests(view) {
  const game = view.game
  const inventory = {}
  for (const pk of Object.keys(game.players).sort()) {
    inventory[pk] = game.players[pk].bag
  }
  return {
    state: sha256Hex(canonicalJson(game)),
    outcome: sha256Hex(
      canonicalJson({
        tip: view.tip,
        rejected: view.rejected,
        history: game.history,
      }),
    ),
    inventory: sha256Hex(canonicalJson(inventory)),
  }
}

export function projectionCounts(events, view) {
  const applied = view.game.history.length
  const rejected = Object.keys(view.rejected).length
  const unique = new Set(events.map((p) => p.s)).size
  const pending = Math.max(0, unique - applied - rejected)
  return { attempted: events.length, valid: applied, rejected, pending }
}
