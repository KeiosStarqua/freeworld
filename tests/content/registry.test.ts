import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ContentError,
  computeDigest,
  computeReachability,
  loadRegistry,
  validateRegistry,
} from '../../scripts/content/validate.ts'

const base = loadRegistry()

function mutate(mutator) {
  const raw = structuredClone(base)
  mutator(raw)
  raw.manifest.pinnedDigest = computeDigest(raw)
  return raw
}

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ContentError, `expected ContentError, got ${err}`)
    assert.equal(err.code, code)
    return true
  })
}

test('repo gameplay-v1 registry validates with a pinned digest', () => {
  const result = validateRegistry(base)
  assert.equal(result.ok, true)
  assert.equal(result.contentVersion, 'gameplay-2026-12-30.1')
  assert.equal(result.registryVersion, 1)
  assert.match(result.digest, /^[0-9a-f]{64}$/)
  assert.equal(base.manifest.pinnedDigest, result.digest)
  assert.equal(result.counts.items, 30)
  assert.equal(result.counts.recipes, 18)
  assert.equal(result.counts.buildings, 19)
  assert.equal(result.counts.foods, 3)
  assert.equal(result.counts.skills, 8)
  assert.equal(result.counts.quests, 7)
  assert.equal(result.counts.biomes, 6)
  assert.equal(result.counts.resources, 10)
  assert.equal(result.counts.wildlife, 4)
  assert.equal(result.counts.encounters, 3)
  assert.equal(result.counts.npcs, 3)
  assert.equal(result.counts.sites, 6)
  assert.deepEqual(result.reachable, {
    items: 30,
    buildings: 19,
    stations: 5,
    recipes: 18,
  })
})

test('content digest is deterministic and independent of authoring order', () => {
  const a = loadRegistry()
  const b = loadRegistry()
  assert.equal(computeDigest(a), computeDigest(b))
  assert.equal(computeDigest(a), a.manifest.pinnedDigest)

  const reordered = structuredClone(a)
  reordered.files['items.json'].items.reverse()
  reordered.manifest.files.reverse()
  const movedKey = reordered.files['recipes.json'].recipes[0]
  reordered.files['recipes.json'].recipes[0] = {
    salvagePolicy: movedKey.salvagePolicy,
    actionStages: movedKey.actionStages,
    xp: movedKey.xp,
    skillId: movedKey.skillId,
    effortCost: movedKey.effortCost,
    outputs: movedKey.outputs,
    inputs: movedKey.inputs,
    station: movedKey.station,
    name: movedKey.name,
    id: movedKey.id,
  }
  assert.equal(computeDigest(reordered), computeDigest(a))
  validateRegistry(reordered)
})

test('registry carries the spec survival, progression, quest and world data', () => {
  const files = base.files
  const foods = Object.fromEntries(files['survival.json'].foods.map((food) => [food.id, food]))
  assert.equal(foods.berries.hunger, 8)
  assert.equal(foods.bread.hunger, 20)
  assert.equal(foods.stew.hunger, 35)
  const tuning = files['survival.json'].tuning
  assert.equal(tuning.startingHp, 100)
  assert.equal(tuning.startingHunger, 80)
  assert.equal(tuning.startingStamina, 100)
  assert.equal(tuning.effortCosts.gather, 4)
  assert.equal(tuning.effortCosts.mining, 6)
  assert.equal(tuning.effortCosts.build, 8)
  assert.equal(tuning.effortPerHungerPoint, 10)
  assert.equal(tuning.rest.staminaRestore, 40)
  assert.equal(tuning.farm.stages, 4)
  assert.equal(tuning.respawn.dropInventory, false)

  const skills = files['skills.json']
  assert.deepEqual(skills.xpThresholds, [0, 30, 80, 160, 280, 450, 700, 1000, 1400, 1900])
  assert.deepEqual(
    skills.skills.map((skill) => skill.id),
    ['woodcutting', 'mining', 'farming', 'construction', 'crafting', 'cooking', 'exploration', 'combat'],
  )

  const items = new Set(files['items.json'].items.map((item) => item.id))
  for (const id of [
    'stone_axe', 'stone_pick', 'copper_axe', 'copper_pick',
    'iron_axe', 'iron_pick', 'crystal_axe', 'crystal_pick',
  ]) {
    assert.ok(items.has(id), `missing tool ${id}`)
  }
  const buildingIds = new Set(files['buildings.json'].buildings.map((b) => b.id))
  for (const id of ['campfire', 'workbench', 'chest', 'tent', 'hut', 'farm', 'furnace', 'mill']) {
    assert.ok(buildingIds.has(id), `missing building ${id}`)
  }
  assert.ok(files['buildings.json'].buildings.length >= 8)
  assert.ok(buildingIds.has('advanced_forge'))
  const recipes = new Map(files['recipes.json'].recipes.map((r) => [r.id, r]))
  for (const id of ['copper_pick', 'iron_pick', 'crystal_pick']) {
    assert.ok(recipes.has(id), `missing tiered recipe ${id}`)
  }
  assert.equal(recipes.get('bread').station, 'campfire')
  assert.equal(recipes.get('stone_axe').station, 'hand')

  const quests = files['quests.json'].quests
  assert.equal(quests.length, 7)
  const chain = quests.map((quest) => quest.id)
  assert.deepEqual(chain, [
    'welcome_to_the_frontier',
    'first_tools',
    'a_place_to_rest',
    'food_for_tomorrow',
    'a_workshop',
    'beyond_the_shore',
    'neighbor_in_need',
  ])
  for (let i = 0; i < quests.length; i++) {
    assert.equal(quests[i].repeatPolicy, 'once')
    assert.deepEqual(quests[i].prerequisites, i === 0 ? [] : [quests[i - 1].id])
  }

  const resources = new Map(files['biomes.json'].resources.map((r) => [r.id, r]))
  assert.equal(resources.get('copper_ore').minToolTier, 1)
  assert.equal(resources.get('iron_ore').minToolTier, 2)
  assert.equal(resources.get('crystal_spire').minToolTier, 3)
  for (const id of ['pine_tree', 'broadleaf_tree', 'rock_outcrop', 'reed_patch', 'berry_bush']) {
    assert.ok(resources.has(id), `missing starter resource ${id}`)
  }
  assert.equal(files['biomes.json'].biomes.length, 6)
  assert.equal(files['sites.json'].sites.length, 6)
  assert.ok(files['sites.json'].sites.some((site) => site.safeZone))
  const behaviors = new Set(files['wildlife.json'].wildlife.map((w) => w.behavior))
  assert.ok(behaviors.has('passive'))
  assert.ok(behaviors.has('territorial'))
  assert.ok(behaviors.has('hostile'))
  const roles = new Set(files['npcs.json'].npcs.map((npc) => npc.role))
  assert.ok(roles.has('guide'))
  assert.ok(roles.has('merchant'))
  assert.ok(files['npcs.json'].npcs.some((npc) =>
    npc.services.some((service) => service.kind === 'trade' && service.trades.length > 0),
  ))
})

test('required starter loop is reachable from raw wood/stone through tools, hut, campfire, farm, food and chest', () => {
  const reach = computeReachability(base)
  for (const item of ['wood', 'stone', 'fiber', 'seed', 'clay', 'water']) {
    assert.ok(reach.obtainable.has(item), `raw item ${item} not obtainable`)
  }
  for (const item of [
    'plank', 'cloth', 'stone_axe', 'stone_pick', 'grain', 'bread', 'stew',
    'bandage', 'copper_ingot', 'copper_pick', 'iron_ingot', 'iron_pick', 'crystal',
    'crystal_pick', 'crystal_axe', 'stone', 'wood',
  ]) {
    assert.ok(reach.obtainable.has(item), `item ${item} not reachable`)
  }
  for (const building of [
    'campfire', 'tent', 'workbench', 'chest', 'hut', 'farm', 'furnace', 'mill', 'advanced_forge',
  ]) {
    assert.ok(reach.built.has(building), `building ${building} not reachable`)
  }
  for (const recipe of [
    'plank', 'cloth', 'stone_axe', 'stone_pick', 'bread', 'stew', 'copper_ingot',
    'copper_pick', 'iron_ingot', 'iron_pick', 'crystal_pick',
  ]) {
    assert.ok(reach.crafted.has(recipe), `recipe ${recipe} not reachable`)
  }
  assert.ok(reach.stations.has('campfire'))
  assert.ok(reach.stations.has('workbench'))
  assert.ok(reach.stations.has('furnace'))
  assert.ok(reach.stations.has('advanced_forge'))
})

test('rejects duplicate ids, bad references, negative/zero costs and bounds violations', () => {
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          const items = raw.files['items.json'].items
          items.push(structuredClone(items[0]))
        }),
      ),
    'UNIQUE_ID',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['recipes.json'].recipes[0].inputs[0].itemId = 'missing_item'
        }),
      ),
    'REFERENCE',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['recipes.json'].recipes[0].inputs[0].qty = -1
        }),
      ),
    'NEGATIVE_COST',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['recipes.json'].recipes[0].inputs[0].qty = 0
        }),
      ),
    'ZERO_COST',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['recipes.json'].recipes[0].outputs = []
        }),
      ),
    'BOUNDS',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['survival.json'].tuning.startingHp = 101
        }),
      ),
    'BOUNDS',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['buildings.json'].buildings[0].footprintCells = [[0, 0], [0, 0]]
        }),
      ),
    'UNIQUE_ID',
  )
})

test('rejects non-recyclable recipe cycles and net-gain recyclable cycles, accepts lossy recyclable cycles', () => {
  const badCycle = {
    id: 'planks_to_wood',
    name: 'Planks to Wood',
    station: 'hand',
    inputs: [{ itemId: 'plank', qty: 1 }],
    outputs: [{ itemId: 'wood', qty: 1 }],
    effortCost: 1,
    skillId: 'construction',
    xp: 1,
    actionStages: 1,
    salvagePolicy: 'none',
  }
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['recipes.json'].recipes.push(structuredClone(badCycle))
        }),
      ),
    'RECIPE_CYCLE',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          const recipe = structuredClone(badCycle)
          recipe.recyclable = true
          recipe.inputs = [{ itemId: 'plank', qty: 1 }]
          recipe.outputs = [{ itemId: 'wood', qty: 3 }]
          raw.files['recipes.json'].recipes.push(recipe)
        }),
      ),
    'RECIPE_NET_GAIN',
  )
  const lossy = mutate((raw) => {
    const recipe = structuredClone(badCycle)
    recipe.id = 'salvage_planks'
    recipe.name = 'Salvage Planks'
    recipe.recyclable = true
    recipe.inputs = [{ itemId: 'plank', qty: 2 }]
    recipe.outputs = [{ itemId: 'wood', qty: 1 }]
    raw.files['recipes.json'].recipes.push(recipe)
  })
  const result = validateRegistry(lossy)
  assert.equal(result.ok, true)
})

test('rejects quest cycles, missing unlock refs, bad food effects and digest mismatches', () => {
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['quests.json'].quests[0].prerequisites = ['neighbor_in_need']
        }),
      ),
    'QUEST_CYCLE',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['quests.json'].quests[0].rewardBundle.xp[0].skillId = 'missing_skill'
        }),
      ),
    'REFERENCE',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['skills.json'].skills[4].milestones[0].unlocks[0].id = 'missing_recipe'
        }),
      ),
    'REFERENCE',
  )
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.files['survival.json'].foods[0].hunger = 9
        }),
      ),
    'REFERENCE',
  )
  const stale = structuredClone(base)
  stale.files['items.json'].items[0].name = 'Driftwood'
  expectCode(() => validateRegistry(stale), 'DIGEST_MISMATCH')
  expectCode(
    () =>
      validateRegistry(
        mutate((raw) => {
          raw.manifest.files[0] = 'other.json'
        }),
      ),
    'MANIFEST',
  )
})
