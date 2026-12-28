// P10 encounter UI controller. Runs the pure P10 state machine locally as an
// explicit preview; it never signs rewards or mutates durable game state.
import {
  EncounterBook,
  createEncounterView,
  journalEntry,
  projectEncounterJournal,
  projectNpcList,
  validateRegistry,
} from '../../encounters/src/index.js'

export function loadEncounterRegistry(raw) {
  return validateRegistry(raw)
}

export function npcProjection(registry, realm, options = {}) {
  return projectNpcList(registry, realm, options)
}

export function encountersForRealm(registry, realm) {
  return Object.values(registry.encounters)
    .filter((def) => def.realm === realm)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((def) => ({
      id: def.id,
      name: def.name,
      difficulty: def.difficulty,
      opponent: def.opponent,
      storyId: def.storyId,
      peacefulSteps: [...def.peaceful.steps],
      dropTable: def.dropTable.map((d) => ({ ...d })),
    }))
}

export class EncounterPreview {
  constructor({ registry, profileId, seed, pk, realm = 'haven' }) {
    this.registry = registry
    this.profileId = profileId
    this.seed = seed
    this.pk = pk
    this.realm = realm
    this.book = new EncounterBook()
    this.id = null
    this.generation = 0
    this.lastResult = null
  }

  start(encounterDef, { peaceful = false } = {}) {
    const def = this.registry.encounters[encounterDef]
    if (!def) throw Error('UNKNOWN_ENCOUNTER')
    if (def.realm !== this.realm) throw Error('WRONG_REALM')
    if (this.id) {
      const prior = this.book.get(this.id)
      if (prior && !['retreat', 'closed'].includes(prior.phase)) {
        try {
          this.book.exit(this.id, this.pk)
        } catch {
          try {
            this.book.surrenderActor(this.id, this.pk)
          } catch {}
        }
      }
    }
    this.generation += 1
    const id = this.book.start(this.registry, {
      profileId: this.profileId,
      seed: this.seed,
      realm: this.realm,
      site: def.site,
      generation: this.generation,
      encounterDef,
      participants: [this.pk],
      profileType: 'open',
    })
    this.id = id
    if (peaceful) {
      this.lastResult = this.book.resolvePeaceful(id, this.registry, this.pk, def.peaceful.steps)
    } else {
      this.book.enter(id, this.registry)
      this.book.beginCollect(id)
    }
    return this.id
  }

  choose(action) {
    const enc = this.require()
    if (enc.phase !== 'collect') return { skipped: 'NOT_COLLECTING' }
    if (action === 'retreat') return this.book.exit(this.id, this.pk)
    return this.book.submitChoice(this.id, this.pk, enc.turn, action)
  }

  resolve() {
    const enc = this.require()
    const result = this.book.resolveTurn(this.id, enc.turn, this.registry)
    if (enc.phase === 'telegraph') {
      // Immediately open the next collection window; turn machine stays explicit.
      this.book.beginCollect(this.id)
    }
    this.lastResult = result
    return result
  }

  close() {
    if (!this.id) return null
    const enc = this.require()
    if (enc.phase === 'reward' || enc.phase === 'retreat') {
      const out = this.book.close(this.id)
      this.lastResult = out
      return out
    }
    return null
  }

  retry() {
    if (!this.id) return null
    const defId = this.require().encounterDef
    return this.start(defId)
  }

  require() {
    const enc = this.id ? this.book.get(this.id) : null
    if (!enc) throw Error('NOT_ACTIVE')
    return enc
  }

  view() {
    if (!this.id) return null
    const enc = this.book.get(this.id)
    if (!enc) return null
    return createEncounterView(enc, this.registry, { actor: this.pk })
  }

  journal(options = {}) {
    if (!this.id) return null
    const enc = this.book.get(this.id)
    if (!enc || !journalEntry(enc, this.registry)) return null
    return projectEncounterJournal(enc, this.registry, options)
  }
}
