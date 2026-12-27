// Player goal machine: one-screen three-step starter goal plus next-goal
// choices and FW-041 recovery when another player empties the spawn area.

export const WORLD_RADIUS = 72

export const STARTER_STEPS = Object.freeze([
  'gather_wood',
  'craft_planks',
  'build_hut',
])

export const NEXT_GOALS = Object.freeze([
  {
    code: 'farming',
    titleKey: 'goals.nextFarming',
    hintKey: 'goals.nextFarmingHint',
    tab: 'Build',
  },
  {
    code: 'trading',
    titleKey: 'goals.nextTrading',
    hintKey: 'goals.nextTradingHint',
    tab: 'Market',
  },
  {
    code: 'blueprint',
    titleKey: 'goals.nextBlueprint',
    hintKey: 'goals.nextBlueprintHint',
    tab: 'Workshop',
  },
  {
    code: 'ruin',
    titleKey: 'goals.nextRuin',
    hintKey: 'goals.nextRuinHint',
    tab: 'Map',
  },
])

export function createGoalState(overrides = {}) {
  return {
    dismissed: false,
    nextGoal: null,
    starter: 'gather_wood',
    ...overrides,
  }
}

export function chooseNextGoal(state, code) {
  if (!NEXT_GOALS.some((g) => g.code === code)) return state
  return { ...state, nextGoal: code }
}

export function dismissGoal(state, dismissed = true) {
  return { ...state, dismissed: !!dismissed }
}

export function gridLookup(grid) {
  if (typeof grid === 'function') return grid
  if (!Array.isArray(grid)) return () => 0
  const side = 2 * WORLD_RADIUS + 1
  return (x, z) => {
    if (x < -WORLD_RADIUS || x > WORLD_RADIUS || z < -WORLD_RADIUS || z > WORLD_RADIUS)
      return 0
    const idx = (z + WORLD_RADIUS) * side + (x + WORLD_RADIUS)
    const entry = grid[idx]
    return Array.isArray(entry) ? entry[1] : Number(entry) || 0
  }
}

const positionKey = (x, z) => `${x},${z}`
const parseKey = (key) => {
  const [x, z] = String(key).split(',').map(Number)
  return { x, z }
}
const distanceSq = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2

export function findNearestResource({
  resourceAt,
  cleared = [],
  buildings = {},
  from = { x: 0, z: 8 },
  resources = [1, 5],
  radius = WORLD_RADIUS,
  skip = new Set(),
} = {}) {
  const clearedSet = cleared instanceof Set ? cleared : new Set(cleared)
  const skipSet = skip instanceof Set ? skip : new Set(skip)
  const isWanted = (r) =>
    Array.isArray(resources) ? resources.includes(r) : resources === r
  let best = null
  const minX = Math.max(-WORLD_RADIUS, from.x - radius)
  const maxX = Math.min(WORLD_RADIUS, from.x + radius)
  const minZ = Math.max(-WORLD_RADIUS, from.z - radius)
  const maxZ = Math.min(WORLD_RADIUS, from.z + radius)
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const key = positionKey(x, z)
      if (clearedSet.has(key) || buildings[key] || skipSet.has(key)) continue
      const r = resourceAt?.(x, z) ?? 0
      if (!isWanted(r)) continue
      const d2 = (x - from.x) ** 2 + (z - from.z) ** 2
      if (
        !best ||
        d2 < best.d2 ||
        (d2 === best.d2 && (z < best.z || (z === best.z && x < best.x)))
      ) {
        best = { x, z, d2, resource: r }
      }
    }
  }
  if (!best) return null
  return {
    x: best.x,
    z: best.z,
    resource: best.resource,
    distance: Math.round(Math.sqrt(best.d2) * 100) / 100,
  }
}

export function findStarterAlternative({
  resourceAt,
  cleared = [],
  buildings = {},
  from = { x: 0, z: 8 },
  nearRadius = 14,
  worldRadius = WORLD_RADIUS,
} = {}) {
  const near = findNearestResource({
    resourceAt,
    cleared,
    buildings,
    from,
    resources: [1, 5],
    radius: nearRadius,
  })
  if (near) return { kind: 'nearby_wood', tile: near, distance: near.distance }
  const far = findNearestResource({
    resourceAt,
    cleared,
    buildings,
    from,
    resources: [1, 5],
    radius: worldRadius,
  })
  if (far) return { kind: 'nearest_resource', resource: 'wood', tile: far, distance: far.distance }
  // Renewable starter activity: any flax/grass gives a seed; a grove costs one
  // seed, is watered with explicit care actions and reaps wood + seed forever.
  const flax = findNearestResource({
    resourceAt,
    cleared,
    buildings,
    from,
    resources: [3],
    radius: worldRadius,
  })
  return {
    kind: 'renewable_starter',
    resource: 'fiber',
    tile: flax,
    steps: ['gather_fiber', 'plant_grove', 'water_grove', 'reap_grove'],
    distance: flax?.distance ?? null,
  }
}

function historyStats(history = [], pk) {
  const stats = {
    woodGathered: 0,
    fiberGathered: 0,
    planksCrafted: 0,
    hutsBuilt: 0,
    farmBuilt: 0,
    tradesPosted: 0,
    designsPublished: 0,
  }
  for (const entry of history) {
    const [id, by, , label] = entry
    if (by !== pk) continue
    const text = String(label || '')
    const numbers = [...text.matchAll(/(\d+)\s+([a-z]+)/g)]
    if (text.startsWith('gathered')) {
      for (const [, amount, resource] of numbers) {
        if (resource === 'wood') stats.woodGathered += Number(amount)
        if (resource === 'fiber') stats.fiberGathered += Number(amount)
      }
    }
    if (text.startsWith('crafted') && /\bplank\b/.test(text)) stats.planksCrafted += 1
    if (text.startsWith('built')) {
      if (/\bhut\b/.test(text)) stats.hutsBuilt += 1
      if (/\bfarm\b/.test(text)) stats.farmBuilt += 1
      if (/\bmill\b/.test(text)) stats.millBuilt = (stats.millBuilt || 0) + 1
    }
    if (text.startsWith('posted a quest') || text === 'listed a trade') stats.tradesPosted += 1
    if (text.startsWith('published the')) stats.designsPublished += 1
    if (text.startsWith('harvested')) stats.harvests = (stats.harvests || 0) + 1
  }
  return stats
}

export function starterGoalModel({
  bag = {},
  realm = 'haven',
  homes = {},
  buildings = {},
  history = [],
  pk = null,
  position = { x: 0, z: 8 },
  resourceAt = null,
  cleared = [],
  nearRadius = 14,
} = {}) {
  const stats = historyStats(history, pk)
  const wood = bag.wood || 0
  const plank = bag.plank || 0
  const stone = bag.stone || 0
  const hasHut =
    !!homes?.[realm] ||
    Object.values(buildings).some((b) => b.kind === 'hut' && (!pk || b.by === pk))
  const gatherDone = stats.woodGathered >= 2 || wood >= 2 || plank >= 2 || hasHut
  const craftDone = stats.planksCrafted >= 1 || plank >= 2 || hasHut
  const buildDone = hasHut
  const step = !gatherDone
    ? 'gather_wood'
    : !craftDone
      ? 'craft_planks'
      : !buildDone
        ? 'build_hut'
        : 'complete'
  const readyToBuild = plank >= 2 && stone >= 2
  let alternative = null
  if (step === 'gather_wood' && resourceAt) {
    alternative = findStarterAlternative({
      resourceAt,
      cleared,
      buildings,
      from: position,
      nearRadius,
    })
  }
  return {
    step,
    steps: STARTER_STEPS.map((code) => ({
      code,
      done:
        code === 'gather_wood'
          ? gatherDone
          : code === 'craft_planks'
            ? craftDone
            : buildDone,
      active:
        (code === 'gather_wood' && step === 'gather_wood') ||
        (code === 'craft_planks' && step === 'craft_planks') ||
        (code === 'build_hut' && step === 'build_hut'),
    })),
    needs: {
      wood: Math.max(0, 2 - wood),
      planks: Math.max(0, 2 - plank),
      stone: Math.max(0, 2 - stone),
    },
    stats,
    readyToBuild,
    alternative,
    nextGoalChoices: NEXT_GOALS.map((g) => ({ ...g })),
  }
}

export function parsePositionKey(key) {
  return parseKey(key)
}

export function distanceBetween(a, b) {
  return Math.round(Math.sqrt(distanceSq(a, b)) * 100) / 100
}
