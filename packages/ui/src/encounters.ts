// P10 encounter UI controller. Runs the pure P10 state machine locally as an
// explicit preview; it never signs rewards or mutates durable game state.
import {
  EncounterBook,
  createEncounterView,
  journalEntry,
  projectEncounterJournal,
  projectNpcList,
  validateRegistry,
} from '../../encounters/src/index.ts'

// Narrow local views of the encounters package: its inferred types are loose
// while it is being typed, so the UI depends only on what it actually reads.
export interface DropEntry {
  [key: string]: unknown
}
export interface EncounterDef {
  id: string
  name: string
  difficulty: unknown
  opponent: unknown
  storyId: unknown
  realm: string
  site: unknown
  peaceful: { steps: string[] }
  dropTable: DropEntry[]
}
export interface EncounterRegistry {
  encounters: Record<string, EncounterDef>
  [key: string]: unknown
}
export interface EncounterState {
  phase: string
  turn: number
  encounterDef: string
  [key: string]: unknown
}
export interface EncounterSummary {
  id: string
  name: string
  difficulty: unknown
  opponent: unknown
  storyId: unknown
  peacefulSteps: string[]
  dropTable: DropEntry[]
}
interface BookPort {
  get(id: string): EncounterState | null | undefined
  start(registry: EncounterRegistry, opts: Record<string, unknown>): string
  enter(id: string, registry: EncounterRegistry): unknown
  beginCollect(id: string): unknown
  exit(id: string, actor: string): unknown
  surrenderActor(id: string, actor: string): unknown
  resolvePeaceful(id: string, registry: EncounterRegistry, actor: string, steps: string[]): unknown
  submitChoice(id: string, actor: string, turn: number, action: string): unknown
  resolveTurn(id: string, turn: number, registry: EncounterRegistry): unknown
  close(id: string): unknown
}
// Untyped-package boundary: cast once, here.
const BookCtor = EncounterBook as unknown as new () => BookPort
const validate = validateRegistry as unknown as (raw: unknown) => EncounterRegistry
const npcList = projectNpcList as unknown as (registry: EncounterRegistry, realm: string, options: unknown) => unknown
const makeView = createEncounterView as unknown as (
  enc: EncounterState,
  registry: EncounterRegistry,
  opts: { actor: string },
) => unknown
const hasJournalEntry = journalEntry as unknown as (enc: EncounterState, registry: EncounterRegistry) => unknown
const projectJournal = projectEncounterJournal as unknown as (
  enc: EncounterState,
  registry: EncounterRegistry,
  options: unknown,
) => unknown

export function loadEncounterRegistry(raw: unknown): EncounterRegistry {
  return validate(raw)
}

export function npcProjection(registry: EncounterRegistry, realm: string, options: unknown = {}): unknown {
  return npcList(registry, realm, options)
}

export function encountersForRealm(registry: EncounterRegistry, realm: string): EncounterSummary[] {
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
  registry: EncounterRegistry
  profileId: string
  seed: unknown
  pk: string
  realm: string
  book: BookPort
  id: string | null
  generation: number
  lastResult: unknown

  constructor({ registry, profileId, seed, pk, realm = 'haven' }: {
    registry: EncounterRegistry
    profileId: string
    seed: unknown
    pk: string
    realm?: string
  }) {
    this.registry = registry
    this.profileId = profileId
    this.seed = seed
    this.pk = pk
    this.realm = realm
    this.book = new BookCtor()
    this.id = null
    this.generation = 0
    this.lastResult = null
  }

  start(encounterDef: string, { peaceful = false }: { peaceful?: boolean } = {}): string {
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

  choose(action: string): unknown {
    const enc = this.require()
    if (enc.phase !== 'collect') return { skipped: 'NOT_COLLECTING' }
    if (action === 'retreat') return this.book.exit(this.id as string, this.pk)
    return this.book.submitChoice(this.id as string, this.pk, enc.turn, action)
  }

  resolve(): unknown {
    const enc = this.require()
    const result = this.book.resolveTurn(this.id as string, enc.turn, this.registry)
    if (enc.phase === 'telegraph') {
      // Immediately open the next collection window; turn machine stays explicit.
      this.book.beginCollect(this.id as string)
    }
    this.lastResult = result
    return result
  }

  close(): unknown {
    if (!this.id) return null
    const enc = this.require()
    if (enc.phase === 'reward' || enc.phase === 'retreat') {
      const out = this.book.close(this.id)
      this.lastResult = out
      return out
    }
    return null
  }

  retry(): string | null {
    if (!this.id) return null
    const defId = this.require().encounterDef
    return this.start(defId)
  }

  require(): EncounterState {
    const enc = this.id ? this.book.get(this.id) : null
    if (!enc) throw Error('NOT_ACTIVE')
    return enc
  }

  view(): unknown {
    if (!this.id) return null
    const enc = this.book.get(this.id)
    if (!enc) return null
    return makeView(enc, this.registry, { actor: this.pk })
  }

  journal(options: unknown = {}): unknown {
    if (!this.id) return null
    const enc = this.book.get(this.id)
    if (!enc || !hasJournalEntry(enc, this.registry)) return null
    return projectJournal(enc, this.registry, options)
  }
}
