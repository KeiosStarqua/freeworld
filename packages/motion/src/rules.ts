import {
  ACTION_COST, MAX_ACTION_POINTS, REST_REFILL, SPAWN_TILE, STEWARD_BURST,
  STEWARD_REFILL_PER_TICK, MotionError, tileKey,
} from './constants.ts'
import {
  buildingOverride, checkInteraction, hasSpawnExit, recallLanding,
  spawnExit, validateRoute,
} from './world.ts'
import type { MotionWorld, Route } from './world.ts'
import type { Tile } from './constants.ts'

export interface OpenProfile {
  kind: 'open'
}
export interface StewardedProfile {
  kind: 'stewarded'
  p05Enabled: boolean
}
export type Profile = OpenProfile | StewardedProfile
export interface Budget {
  movement: number
  action: number
}
export interface Anchor {
  tile: Tile
  revision: number
}
export interface PlayerMotionState {
  realm: string
  anchor: Anchor
  budget: Budget
  unresolvedEncounter: unknown
  lastSignedTick: number | null
}
export interface MotionState {
  players?: Record<string, PlayerMotionState>
}
export interface StewardedState {
  lastSignedTick?: number | null
}
/** A game action as carried in an intent (`tag` selects the variant). */
export interface GameAction {
  tag?: string
  x?: number
  z?: number
  kind?: string
  [key: string]: unknown
}
export type IntentAction =
  | { kind: 'move' }
  | { kind: 'act'; action: GameAction }
  | { kind: 'recall' }
  | { kind: 'rest' }
  | { kind: 'surrender' }
export interface SpatialIntent {
  realm: string
  startRevision: number
  route: Route
  action: IntentAction
}
/** Minimal game-state shape read by the rules mirror. */
export interface GameLike {
  players?: Record<
    string,
    {
      realm?: string
      homes?: Record<string, readonly [number, number] | Tile | undefined>
    } | undefined
  >
}
export interface SpatialValidation {
  end: Tile
  movementCost: number
  actionCost: number
  nextRevision: number
  landing: Tile | null
  routeSteps: number
}
export type InteractionTag =
  | 'gather' | 'build' | 'remove' | 'tend' | 'reap' | 'home' | 'travel' | 'note'

// Client/test mirror of contracts/legacy-world/src/v2/motion.rs action rules and budgets.
// Durable authority remains Rust; P13 uses this only for prediction/clarity.

export const OPEN: Readonly<OpenProfile> = Object.freeze({ kind: 'open' as const })
export function stewarded(p05Enabled = false): StewardedProfile {
  return { kind: 'stewarded', p05Enabled: !!p05Enabled }
}

export function fullBudget(): Budget {
  return { movement: MAX_ACTION_POINTS, action: MAX_ACTION_POINTS }
}

export function restOpen(budget: Budget): Budget {
  budget.movement = Math.min(MAX_ACTION_POINTS, budget.movement + REST_REFILL)
  budget.action = Math.min(MAX_ACTION_POINTS, budget.action + REST_REFILL)
  return budget
}

export function spendMovement(budget: Budget, cost: number): void {
  if (cost < 0 || budget.movement - cost < 0) {
    throw new MotionError('INSUFFICIENT_MOVEMENT')
  }
  budget.movement -= cost
}

export function spendAction(budget: Budget, cost: number): void {
  if (cost < 0 || budget.action - cost < 0) {
    throw new MotionError('INSUFFICIENT_ACTION')
  }
  budget.action -= cost
}

// Stewarded refill comes only from signed operator receipt ticks; client
// clock advances never add credit. P05-disabled is explicit unsupported.
export function reconcileStewarded(
  profile: Profile,
  budget: Budget,
  state: StewardedState,
  signedOperatorTick: number,
  clientClockMs?: number,
): Budget {
  void clientClockMs
  if (profile.kind === 'open') throw new MotionError('WRONG_PROFILE')
  if (!profile.p05Enabled) throw new MotionError('STEWARDED_UNSUPPORTED')
  if (state.lastSignedTick === undefined || state.lastSignedTick === null) {
    state.lastSignedTick = signedOperatorTick
    return budget
  }
  if (signedOperatorTick < state.lastSignedTick) {
    throw new MotionError('INVALID_TICK')
  }
  const delta = signedOperatorTick - state.lastSignedTick
  if (delta > 0) {
    const ticks = Math.min(
      delta,
      Math.floor(STEWARD_BURST / STEWARD_REFILL_PER_TICK),
    )
    const add = ticks * STEWARD_REFILL_PER_TICK
    budget.movement = Math.min(MAX_ACTION_POINTS, budget.movement + add)
    budget.action = Math.min(MAX_ACTION_POINTS, budget.action + add)
    state.lastSignedTick = signedOperatorTick
  }
  return budget
}

export function actionTarget(action: GameAction | null | undefined): Tile | null {
  if (!action || typeof action !== 'object') return null
  const tag = action.tag
  if (
    tag === 'gather' || tag === 'build' || tag === 'remove' ||
    tag === 'tend' || tag === 'reap' || tag === 'home' ||
    tag === 'travel' || tag === 'note'
  ) {
    return { x: action.x as number, z: action.z as number } // validated by caller (integer check)
  }
  return null
}

export function actionInteraction(action: GameAction | null | undefined): InteractionTag | null {
  const tag = action?.tag
  if (tag === 'gather') return 'gather'
  if (tag === 'build') return 'build'
  if (tag === 'remove') return 'remove'
  if (tag === 'tend') return 'tend'
  if (tag === 'reap') return 'reap'
  if (tag === 'home') return 'home'
  if (tag === 'travel') return 'travel'
  if (tag === 'note') return 'note'
  return null
}

function validateBuildSpawn(world: MotionWorld, target: Tile, kind: string | undefined): void {
  if (target.x === SPAWN_TILE.x && target.z === SPAWN_TILE.z) {
    throw new MotionError('PROTECTED_SPAWN')
  }
  const overrideKind = buildingOverride(kind)
  if (overrideKind === 'solid' || overrideKind === 'door') {
    const simulated = world.clone()
    simulated.setOverride(target, overrideKind)
    if (!spawnExit(simulated, SPAWN_TILE)) {
      throw new MotionError('SPAWN_EXIT_BLOCKED')
    }
  }
}

export function currentPlayer(state: MotionState, author: string, game?: GameLike): PlayerMotionState {
  const existing = state.players?.[author]
  if (existing) return existing
  return {
    realm: game?.players?.[author]?.realm || 'haven',
    anchor: { tile: { ...SPAWN_TILE }, revision: 0 },
    budget: fullBudget(),
    unresolvedEncounter: null,
    lastSignedTick: null,
  }
}

export function homeOf(game: GameLike | null | undefined, author: string, realm: string): Tile | null {
  const home = game?.players?.[author]?.homes?.[realm]
  if (!home) return null
  if (Array.isArray(home)) {
    const pair = home as readonly [number, number] // isArray does not narrow readonly tuples
    return { x: pair[0], z: pair[1] }
  }
  const tile = home as Tile
  return { x: tile.x, z: tile.z }
}

export function validateSpatialIntent(
  profile: Profile,
  world: MotionWorld,
  game: GameLike | undefined,
  state: MotionState,
  author: string,
  intent: SpatialIntent,
): SpatialValidation {
  if (profile.kind === 'stewarded' && !profile.p05Enabled) {
    throw new MotionError('STEWARDED_UNSUPPORTED')
  }
  const player = currentPlayer(state, author, game)
  const gameRealm = game?.players?.[author]?.realm || 'haven'
  if (intent.realm !== player.realm || gameRealm !== player.realm) {
    throw new MotionError('WRONG_REALM')
  }
  if (intent.startRevision !== player.anchor.revision) {
    throw new MotionError('STALE_ANCHOR')
  }
  const route = validateRoute(world, player.anchor.tile, intent.route)
  const end = route.end
  const nextRevision = player.anchor.revision + 1
  let actionCost = 0
  let landing: Tile | null = null
  const action = intent.action

  if (action.kind === 'move') {
    if (route.steps === 0) throw new MotionError('EMPTY_MOVE')
  } else if (action.kind === 'act') {
    actionCost = ACTION_COST
    const inner = action.action
    if (inner.tag === 'return' && player.unresolvedEncounter) {
      throw new MotionError('UNRESOLVED_ENCOUNTER')
    }
    if (inner.tag === 'return' && route.steps !== 0) {
      throw new MotionError('ROUTE_NOT_EMPTY')
    }
    const target = actionTarget(inner)
    if (target) {
      if (!Number.isInteger(target.x) || !Number.isInteger(target.z)) {
        throw new MotionError('OUTSIDE_MAP')
      }
      const from = { x: end.x * 100, z: end.z * 100 }
      checkInteraction(world, from, target)
      if (
        inner.tag === 'home' &&
        (target.x !== end.x || target.z !== end.z)
      ) {
        throw new MotionError('HOME_NOT_REACHED')
      }
      if (inner.tag === 'build') {
        validateBuildSpawn(world, target, inner.kind)
      }
      if (inner.tag === 'travel') landing = { ...SPAWN_TILE }
    } else if (inner.tag === 'return') {
      landing = { ...SPAWN_TILE }
    }
  } else if (action.kind === 'recall') {
    if (route.steps !== 0) throw new MotionError('ROUTE_NOT_EMPTY')
    if (player.unresolvedEncounter) throw new MotionError('UNRESOLVED_ENCOUNTER')
    landing = recallLanding(world, homeOf(game, author, player.realm))
    actionCost = ACTION_COST
  } else if (action.kind === 'rest') {
    if (route.steps !== 0) throw new MotionError('ROUTE_NOT_EMPTY')
    if (profile.kind === 'stewarded') {
      throw new MotionError('REST_UNSUPPORTED_IN_STEWARDED')
    }
  } else if (action.kind === 'surrender') {
    if (route.steps !== 0) throw new MotionError('ROUTE_NOT_EMPTY')
  } else {
    throw new MotionError('INVALID_ROUTE_ENCODING')
  }

  if (route.movementCost > player.budget.movement) {
    throw new MotionError('INSUFFICIENT_MOVEMENT')
  }
  if (actionCost > player.budget.action) {
    throw new MotionError('INSUFFICIENT_ACTION')
  }
  return {
    end,
    movementCost: route.movementCost,
    actionCost,
    nextRevision,
    landing,
    routeSteps: route.steps,
  }
}

export function publicStateShape(state: MotionState): { players: Record<string, PlayerMotionState> } {
  return {
    players: Object.fromEntries(
      Object.entries(state.players || {}).map(([key, player]) => [
        key,
        {
          realm: player.realm,
          anchor: {
            tile: { x: player.anchor.tile.x, z: player.anchor.tile.z },
            revision: player.anchor.revision,
          },
          budget: { ...player.budget },
          unresolvedEncounter: player.unresolvedEncounter ?? null,
          lastSignedTick: player.lastSignedTick ?? null,
        },
      ]),
    ),
  }
}

export { hasSpawnExit, tileKey }
