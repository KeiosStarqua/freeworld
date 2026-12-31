import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createGameRuntime } from '../../packages/game-runtime/src/index.ts'
import {
  selectEquipment,
  selectQuests,
  selectSkills,
  selectSurvival,
} from '../../packages/game-runtime/src/selectors.ts'
import type { RuntimeState } from '../../packages/game-runtime/src/types.ts'

const pk = 'a'.repeat(64)

const BOOK = {
  craft: { plank: [['wood', 2]] },
  build: {
    campfire: [['wood', 3]],
    tent: [['cloth', 2]],
    farm: [['wood', 2]],
    workbench: [['plank', 2]],
  },
  quests: [
    {
      id: 'welcome_to_the_frontier',
      version: 1,
      prerequisites: [],
      objectives: [{ event: 'reach', id: 'reach_resource', required: 1 }],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'harbor_guide',
    },
    {
      id: 'first_tools',
      version: 1,
      prerequisites: ['welcome_to_the_frontier'],
      objectives: [
        { event: 'gather', id: 'wood', required: 3 },
        { event: 'gather', id: 'stone', required: 3 },
        { event: 'craft', id: 'stone_tool', required: 1 },
      ],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'harbor_guide',
    },
    {
      id: 'a_place_to_rest',
      version: 1,
      prerequisites: ['first_tools'],
      objectives: [
        { event: 'build', id: 'campfire', required: 1 },
        { event: 'build', id: 'shelter', required: 1 },
      ],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'harbor_guide',
    },
    {
      id: 'food_for_tomorrow',
      version: 1,
      prerequisites: ['a_place_to_rest'],
      objectives: [
        { event: 'plant', id: 'plant', required: 1 },
        { event: 'tend', id: 'tend', required: 2 },
        { event: 'harvest', id: 'harvest', required: 3 },
        { event: 'cook', id: 'bread', required: 1 },
      ],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'village_elder',
    },
    {
      id: 'a_workshop',
      version: 1,
      prerequisites: ['food_for_tomorrow'],
      objectives: [
        { event: 'build', id: 'workbench', required: 1 },
        { event: 'build', id: 'chest', required: 1 },
        { event: 'repair', id: 'repair', required: 1 },
      ],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'village_elder',
    },
    {
      id: 'beyond_the_shore',
      version: 1,
      prerequisites: ['a_workshop'],
      objectives: [{ event: 'discover', id: 'discover', required: 1 }],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'harbor_guide',
    },
    {
      id: 'neighbor_in_need',
      version: 1,
      prerequisites: ['beyond_the_shore'],
      objectives: [
        { event: 'post_listing', id: 'post_listing', required: 1 },
        { event: 'complete_trade', id: 'complete_trade', required: 1 },
      ],
      rewards: [],
      scope: 'player',
      repeat_policy: 'once',
      source: 'village_elder',
    },
  ],
  skills: {
    maxLevel: 10,
    xpThresholds: [0, 30, 80, 160, 280, 450, 700, 1000, 1400, 1900],
    ids: [
      'woodcutting',
      'mining',
      'farming',
      'construction',
      'smithing',
      'crafting',
      'cooking',
      'exploration',
      'combat',
    ],
    milestones: [
      { id: 'woodcutting:2', skill: 'Woodcutting', level: 2, perk: { kind: 'yield_bonus', target: 'wood', amount: 1 } },
      { id: 'mining:2', skill: 'Mining', level: 2, perk: { kind: 'yield_bonus', target: 'stone', amount: 1 } },
    ],
  },
}

function stateWithPlayer(player: Record<string, unknown>): RuntimeState {
  return {
    locale: 'en',
    realm: 'haven',
    book: BOOK,
    session: { pk },
    view: {
      game: {
        players: { [pk]: player },
        realms: { haven: { name: 'Haven', seed: 1, grow: 4, yield_rate: 1, buildings: {}, notes: {} } },
        history: [],
      },
      rejected: {},
      visitors: {},
    },
  } as unknown as RuntimeState
}

test('survival selector clamps stats, marks downed and emits non-color warnings', () => {
  const absent = selectSurvival(stateWithPlayer({}))
  assert.equal(absent.present, false)
  assert.deepEqual(absent.stats, [])
  assert.deepEqual(absent.warnings, [])

  const clamped = selectSurvival(
    stateWithPlayer({
      survival: {
        hp: 150,
        hunger: -5,
        stamina: 15,
        status: 'Alive',
        effort_counter: 12,
        spawn_anchor: { realm: 'haven', x: 1, z: 2 },
      },
    }),
  )
  assert.equal(clamped.present, true)
  assert.equal(clamped.hp, 100)
  assert.equal(clamped.hunger, 0)
  assert.equal(clamped.stamina, 15)
  assert.equal(clamped.effortCounter, 12)
  assert.deepEqual(clamped.spawnAnchor, { realm: 'haven', x: 1, z: 2 })
  assert.equal(clamped.stats.find((s) => s.id === 'hp')?.pct, 100)
  assert.equal(clamped.stats.find((s) => s.id === 'hunger')?.low, true)
  assert.equal(clamped.stats.find((s) => s.id === 'stamina')?.low, true)
  assert.deepEqual(
    clamped.warnings.map((w) => w.code),
    ['starving', 'low_stamina'],
  )
  assert.ok(clamped.warnings.every((w) => w.key.startsWith('survival.')))

  const low = selectSurvival(stateWithPlayer({ survival: { hp: 20, hunger: 60, stamina: 60, status: 'Alive' } }))
  assert.deepEqual(low.warnings.map((w) => w.code), ['low_hp'])
  assert.equal(low.warnings[0]?.severity, 'warn')

  const downed = selectSurvival(
    stateWithPlayer({ survival: { hp: 0, hunger: 0, stamina: 0, status: 'Downed' } }),
  )
  assert.equal(downed.downed, true)
  assert.equal(downed.warnings[0]?.code, 'downed')
  assert.equal(downed.warnings[0]?.severity, 'danger')
})

test('skills selector reads progression thresholds and xp to next level', () => {
  const absent = selectSkills(stateWithPlayer({}))
  assert.equal(absent.present, false)
  assert.deepEqual(absent.skills, [])

  const skills = selectSkills(
    stateWithPlayer({
      progress: {
        skills: {
          Woodcutting: { skill_id: 'Woodcutting', xp: 30 },
          Mining: { skill_id: 'mining', xp: 29 },
          Cooking: { skill_id: 'Cooking', xp: 1900 },
          fishing: { skill_id: 'fishing', xp: 5 },
        },
      },
    }),
  )
  assert.equal(skills.present, true)
  const wood = skills.skills.find((s) => s.id === 'woodcutting')
  assert.ok(wood)
  assert.equal(wood.level, 2)
  assert.equal(wood.xp, 30)
  assert.equal(wood.toNext, 50)
  assert.equal(wood.nextThreshold, 80)
  assert.equal(wood.max, false)
  assert.equal(wood.pct, 0)
  const mining = skills.skills.find((s) => s.id === 'mining')
  assert.ok(mining)
  assert.equal(mining.level, 1)
  assert.equal(mining.toNext, 1)
  assert.ok(mining.pct > 90 && mining.pct < 100)
  const cooking = skills.skills.find((s) => s.id === 'cooking')
  assert.ok(cooking)
  assert.equal(cooking.level, 10)
  assert.equal(cooking.max, true)
  assert.equal(cooking.toNext, 0)
  assert.equal(cooking.pct, 100)
  const fishing = skills.skills.find((s) => s.id === 'fishing')
  assert.ok(fishing)
  assert.equal(fishing.level, 1)
  assert.equal(skills.skills.filter((s) => s.id === 'woodcutting').length, 1)
  assert.deepEqual(wood.milestones, [{ id: 'woodcutting:2', level: 2, unlocked: true }])
  assert.deepEqual(mining.milestones, [{ id: 'mining:2', level: 2, unlocked: false }])

  const noBook = { ...stateWithPlayer({ progress: { skills: { Woodcutting: { skill_id: 'Woodcutting', xp: 30 } } } }), book: null }
  assert.equal(selectSkills(noBook).present, false)
})

test('quest selector projects active objectives, claimability and available quests', () => {
  const absent = selectQuests(stateWithPlayer({}))
  assert.equal(absent.present, false)
  assert.deepEqual(absent.active, [])
  assert.deepEqual(absent.available, [])

  const quests = selectQuests(
    stateWithPlayer({
      progress: {
        active_quests: {
          welcome_to_the_frontier: {
            quest_id: 'welcome_to_the_frontier',
            objective_counters: { reach_resource: 0 },
            completed: false,
            claimed: false,
          },
          a_workshop: {
            quest_id: 'a_workshop',
            objective_counters: { workbench: 1, chest: 1, repair: 1 },
            objective_requirements: { workbench: 1, chest: 1, repair: 1 },
            completed: true,
            claimed: false,
          },
        },
        completed_quests: ['a_place_to_rest'],
        unlocked: ['recipe:plank'],
      },
    }),
  )
  assert.equal(quests.present, true)
  const welcome = quests.active.find((q) => q.id === 'welcome_to_the_frontier')
  assert.ok(welcome)
  assert.equal(welcome.title, 'Welcome to the Frontier')
  assert.equal(welcome.completed, false)
  assert.equal(welcome.canClaim, false)
  assert.deepEqual(welcome.objectives[0], {
    id: 'reach_resource',
    label: 'Reach Resource',
    progress: 0,
    count: 1,
    done: false,
  })
  const workshop = quests.active.find((q) => q.id === 'a_workshop')
  assert.ok(workshop)
  assert.equal(workshop.completed, true)
  assert.equal(workshop.canClaim, true)
  assert.equal(workshop.objectives.every((o) => o.done), true)
  assert.deepEqual(quests.completed, [{ id: 'a_place_to_rest', title: 'A Place to Rest' }])
  assert.ok(quests.available.some((q) => q.id === 'food_for_tomorrow' && q.canAccept))
  assert.equal(quests.available.some((q) => q.id === 'first_tools'), false)
  assert.deepEqual(quests.unlocked, ['recipe:plank'])

  const noBook = {
    ...stateWithPlayer({
      progress: {
        active_quests: { welcome_to_the_frontier: { quest_id: 'welcome_to_the_frontier' } },
      },
    }),
    book: null,
  }
  assert.equal(selectQuests(noBook).present, false)
})

test('equipment selector projects equipped and carried durability when present', () => {
  assert.equal(selectEquipment(stateWithPlayer({})).present, false)

  const equipment = selectEquipment(
    stateWithPlayer({
      inventory: {
        unique_items: {
          inst1: { instance_id: 'inst1', item_id: 'stone_axe', durability: 90, durability_max: 120 },
          inst2: { instance_id: 'inst2', item_id: 'cloth_tunic', durability: 40, max: 80 },
        },
        equipment: { mainHand: 'inst1' },
      },
      durability: { pick: 30 },
    }),
  )
  assert.equal(equipment.present, true)
  assert.equal(equipment.equipped.length, 1)
  assert.equal(equipment.equipped[0].item, 'stone_axe')
  assert.equal(equipment.equipped[0].durability?.value, 90)
  assert.equal(equipment.equipped[0].durability?.max, 120)
  assert.equal(equipment.equipped[0].durability?.pct, 75)
  assert.equal(equipment.carried.length, 1)
  assert.equal(equipment.carried[0].item, 'cloth_tunic')
  assert.equal(equipment.carried[0].durability?.pct, 50)
  assert.equal(equipment.durabilityByItem.stone_axe?.value, 90)
  assert.equal(equipment.durabilityByItem.pick?.value, 30)
  assert.equal(equipment.durabilityByItem.pick?.max, null)
})

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
  }
}

function fakeRenderer() {
  const info = {
    target: [0, 7] as [number, number],
    resource: 1,
    height: 1,
    pos: [2.7, 8.2] as [number, number],
    dir: 0,
    yaw: 0,
    peers: [] as string[],
    travelers: [] as [string, number, number][],
    distance: 5,
  }
  return {
    info: () => info,
    set: () => {},
    start: () => {},
    stop: () => {},
    moveKey: () => {},
    stick: { x: 0, z: 0 },
    drawMap: () => {},
    goToPeer: () => true,
    go: () => {},
    zoom: () => {},
    goHome: () => true,
    stats: () => ({ chunks: { chunks: 0 }, quality: { name: 'high' }, reducedMotion: false }),
    getQuality: () => ({ level: 0, name: 'high', manual: false }),
    setQuality: () => ({}),
    setKeymap: () => ({}),
    setReducedMotion: () => true,
    dispose: () => {},
    _info: info,
  }
}

async function boot() {
  const wasmBytes = fs.readFileSync('artifacts/wasm/engine.wasm')
  const rendererRef: { current: ReturnType<typeof fakeRenderer> | null } = { current: null }
  const runtime = createGameRuntime({
    ports: {
      storage: memoryStorage(),
      clock: { now: () => 1700000000000, setInterval: () => 1, clearInterval: () => {} },
      location: { pathname: '/', protocol: 'http:', host: '127.0.0.1:8080', search: '' },
      createRenderer: () => {
        rendererRef.current = fakeRenderer()
        return rendererRef.current
      },
      session: {
        domain: 'freeworld/v1/archipelago',
        key: '4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3',
        wasmBytes,
        skipLegacy: true,
        unrefTimers: true,
        healthIntervalMs: 100000,
      },
    },
  })
  runtime.attachRenderer('canvas')
  await runtime.start()
  await runtime.commands.chooseStart('solo')
  return { runtime, renderer: rendererRef.current! }
}

test('runtime survival/quest commands dispatch the additive action payloads', async () => {
  const { runtime, renderer } = await boot()
  try {
    const calls: unknown[] = []
    const session = runtime.session as { act: (action: unknown) => Promise<unknown> }
    session.act = async (action: unknown) => {
      calls.push(action)
      return 'recorded'
    }

    const eaten = await runtime.commands.eat('berries')
    assert.equal(eaten.ok, true)
    assert.equal(eaten.label, 'recorded')
    await runtime.commands.acceptQuest('welcome_to_the_frontier')
    await runtime.commands.claimQuest('a_workshop')
    assert.deepEqual(calls, [
      { Eat: 'berries' },
      { QuestAccept: 'welcome_to_the_frontier' },
      { QuestClaim: 'a_workshop' },
    ])

    await runtime.commands.respawn()
    assert.deepEqual(calls[calls.length - 1], 'Respawn')

    // No camp at the selected target: rest reports the rounded player position.
    renderer._info.target = [0, 7]
    renderer._info.distance = 5
    await runtime.commands.rest()
    assert.deepEqual(calls[calls.length - 1], { Rest: [3, 8] })

    // A campfire at the selected target within reach uses the target tile.
    const state = runtime.store.getState()
    const pk = state.session.pk
    const haven = state.view!.game.realms.haven!
    runtime.store.setState({
      view: {
        ...state.view!,
        game: {
          ...state.view!.game,
          realms: {
            ...state.view!.game.realms,
            haven: {
              ...haven,
              buildings: {
                ...(haven.buildings || {}),
                '0,7': { kind: 'campfire', by: pk, x: 0, z: 7 },
              },
            },
          },
        },
      },
    })
    renderer._info.distance = 1.2
    await runtime.commands.rest()
    assert.deepEqual(calls[calls.length - 1], { Rest: [0, 7] })

    // Far targeted camp is rejected by the existing reach check before dispatch.
    const before = calls.length
    renderer._info.distance = 5
    await assert.rejects(
      () => runtime.commands.rest(),
      (error: unknown) => (error as { code?: string }).code === 'MOVE_CLOSER',
    )
    assert.equal(calls.length, before)

    await assert.rejects(
      () => runtime.commands.eat('  '),
      (error: unknown) => (error as { code?: string }).code === 'FOOD_REQUIRED',
    )
    await assert.rejects(
      () => runtime.commands.acceptQuest(''),
      (error: unknown) => (error as { code?: string }).code === 'QUEST_REQUIRED',
    )
    await assert.rejects(
      () => runtime.commands.claimQuest(''),
      (error: unknown) => (error as { code?: string }).code === 'QUEST_REQUIRED',
    )
  } finally {
    runtime.dispose()
  }
})
