import test from 'node:test'
import assert from 'node:assert/strict'
import {
  selectEquipment,
  selectHandoffs,
  selectInventory,
  selectInventoryModel,
  selectMarkets,
  selectParties,
  selectTargetTile,
  selectVillages,
  selectWorldEncounters,
} from '../../packages/game-runtime/src/selectors.ts'
import type { RuntimeState } from '../../packages/game-runtime/src/types.ts'

const pk = 'a'.repeat(64)

function stateWith(extra: Record<string, unknown> = {}): RuntimeState {
  const player = {
    name: 'Scout aaaaa',
    realm: 'haven',
    bag: { wood: 3 },
    homes: {},
    memberships: {},
    ...(extra.player as Record<string, unknown> | undefined),
  }
  const realm = {
    name: 'Haven',
    seed: 1,
    grow: 4,
    yield_rate: 1,
    buildings: {},
    notes: {},
    ...(extra.realm as Record<string, unknown> | undefined),
  }
  const game = {
    players: { [pk]: player },
    realms: { haven: realm },
    history: [],
    ...(extra.game as Record<string, unknown> | undefined),
  }
  return {
    locale: 'en',
    realm: 'haven',
    session: { pk },
    rendererInfo: extra.rendererInfo,
    outboxRecords: [],
    confirmedBag: null,
    encounterRegistry: null,
    encounter: { activeId: null, view: null, journal: null },
    prefs: { muted: [], blocked: [], hiddenCategories: [] },
    adapter: { selectedListingId: null },
    view: { game, rejected: {}, visitors: {} },
  } as unknown as RuntimeState
}

test('legacy views without authoritative projections stay null/absent-safe', () => {
  const state = stateWith()
  const inv = selectInventory(state)
  assert.equal(inv.rows.length, 1)
  assert.equal(inv.inventory.present, false)
  assert.equal(selectInventoryModel(state).present, false)
  assert.deepEqual(selectInventoryModel(state).slots, [])
  assert.equal(selectInventoryModel(state).capacitySlots, 24)
  assert.deepEqual(selectTargetTile(state), { tile: null, building: null, drops: [], chest: null })
  assert.deepEqual(selectWorldEncounters(state), [])
  assert.equal(selectVillages(state).present, false)
  assert.equal(selectParties(state).present, false)
  assert.equal(selectMarkets(state).present, false)
  assert.equal(selectHandoffs(state).present, false)
  assert.equal(selectHandoffs(state).account, null)
  assert.deepEqual(selectHandoffs(state).offers, [])
})

test('inventory projection exposes 24 slots, weight, unique durability and equipment', () => {
  const state = stateWith({
    player: {
      bag: { wood: 3, axe: 1 },
      inventory: {
        owner: pk,
        capacity_slots: 24,
        weight_limit_100: 4000,
        weight_100: 150,
        revision: 4,
        slots: {
          '0': { slot_id: 0, item_id: 'wood', qty: 3, quality: 0, instance_id: null },
          '1': {
            slot_id: 1,
            item_id: 'axe',
            qty: 1,
            quality: 0,
            instance_id: 'mig:axe:0',
          },
        },
        unique_items: {
          'mig:axe:0': { instance_id: 'mig:axe:0', item_id: 'axe', durability: 70 },
        },
        equipment: {},
      },
    },
  })
  const model = selectInventory(state).inventory
  assert.equal(model.present, true)
  assert.equal(model.capacitySlots, 24)
  assert.equal(model.usedSlots, 2)
  assert.equal(model.weight100, 150)
  assert.equal(model.weight, 1.5)
  assert.equal(model.weightLimit, 40)
  assert.equal(model.cells.length, 24)
  assert.equal(model.cells[0]?.item, 'wood')
  assert.equal(model.cells[1]?.durability?.value, 70)
  assert.equal(model.cells[1]?.unique, true)
  assert.equal(model.cells[2], null)
  assert.equal(selectEquipment(state).carried[0]?.item, 'axe')

  const equipped = stateWith({
    player: {
      inventory: {
        capacity_slots: 24,
        weight_limit_100: 4000,
        weight_100: 150,
        slots: {},
        unique_items: {
          inst: { instance_id: 'inst', item_id: 'axe', durability: 40 },
        },
        equipment: { MainHand: 'inst' },
      },
    },
  })
  const eq = selectInventoryModel(equipped)
  assert.equal(eq.slots.length, 0)
  assert.equal(eq.equippedSlots.length, 1)
  assert.equal(eq.equippedSlots[0]?.slot, 'MainHand')
  assert.equal(eq.equippedSlots[0]?.item, 'axe')
  assert.equal(eq.equippedSlots[0]?.durability?.value, 40)
  assert.equal(selectEquipment(equipped).equipped[0]?.item, 'axe')
})

test('target tile projection resolves chest contents and drops', () => {
  const state = stateWith({
    rendererInfo: { target: [2, 7], pos: [2, 8], distance: 1 },
    realm: {
      buildings: {
        '2,7': { kind: 'chest', by: pk, x: 2, z: 7 },
        '3,7': { kind: 'hut', by: pk, x: 3, z: 7 },
      },
      containers: {
        '2,7': {
          capacity_slots: 24,
          weight_limit_100: 40000,
          weight_100: 100,
          slots: { '0': { slot_id: 0, item_id: 'stone', qty: 2 } },
          unique_items: {},
          equipment: {},
        },
      },
      drops: { '3,7': [{ drop_id: 'd1', item_id: 'wood', qty: 2 }] },
    },
  })
  const chest = selectTargetTile(state)
  assert.deepEqual(chest.tile, [2, 7])
  assert.equal(chest.building?.kind, 'chest')
  assert.equal(chest.chest?.slots[0]?.item, 'stone')
  assert.equal(chest.chest?.slots[0]?.qty, 2)

  const drops = selectTargetTile({
    ...state,
    rendererInfo: { ...state.rendererInfo!, target: [3, 7] },
  } as RuntimeState)
  assert.equal(drops.drops.length, 1)
  assert.equal(drops.chest, null)
})

test('world encounter selector projects phases, participants and claimability', () => {
  const other = 'b'.repeat(64)
  const state = stateWith({
    game: {
      encounters: {
        encounters: {
          e1: {
            id: 'e1',
            template_id: 'ruin_guardian',
            difficulty: 3,
            target: { realm: 'haven', site: 'ruins', x: 1, z: 2, enemy_generation: 7 },
            phase: 'victory',
            turn: 4,
            turn_cap: 24,
            max_participants: 4,
            enemy: {
              hp: 0,
              max_hp: 100,
              status: 'defeated',
              telegraph: { code: 'slam', damage: 12, turn: 4, target: pk },
            },
            participants: {
              [pk]: { pk, hp: 40, max_hp: 100, stamina: 60, max_stamina: 100, status: 'active' },
              [other]: { pk: other, hp: 0, max_hp: 100, status: 'downed', missing: true },
            },
            choices: {},
            reward_state: {
              rewards: {
                r1: {
                  reward_id: 'r1',
                  player_pk: pk,
                  bundle: [{ item_id: 'crystal', qty: 2 }],
                  status: 'escrowed',
                  escrow_bundle: [{ item_id: 'crystal', qty: 2 }],
                },
              },
            },
          },
          e2: {
            id: 'e2',
            template_id: 'small_game',
            target: { realm: 'ember', site: 'deer', x: 0, z: 0 },
            phase: 'waiting',
            participants: { [other]: { status: 'active' } },
          },
        },
      },
    },
  })
  const list = selectWorldEncounters(state)
  assert.equal(list.length, 1)
  const enc = list[0]
  assert.equal(enc.id, 'e1')
  assert.equal(enc.phase, 'victory')
  assert.equal(enc.canClaim, true)
  assert.equal(enc.canSettle, true)
  assert.equal(enc.canChoose, false)
  assert.equal(enc.myParticipant?.isMe, true)
  assert.equal(enc.participants.length, 2)
  assert.equal(enc.enemy.telegraph?.code, 'slam')
  assert.equal(enc.reward?.status, 'escrowed')
  assert.deepEqual(enc.reward?.bundle, [{ item: 'crystal', qty: 2 }])
  assert.equal(enc.canRespawn, false)

  const waiting = selectWorldEncounters(
    stateWith({
      game: {
        encounters: {
          encounters: {
            w1: {
              id: 'w1',
              template_id: 'ruin_guardian',
              target: { realm: 'haven', site: 'ruins', x: 1, z: 2, enemy_generation: 1 },
              phase: 'waiting',
              turn: 0,
              participants: { [pk]: { pk, hp: 100, max_hp: 100, status: 'active' } },
            },
          },
        },
      },
    }),
  )[0]
  assert.equal(waiting.canBegin, true)
  assert.equal(waiting.canPeaceful, true)
  assert.equal(waiting.canJoin, false)
  assert.equal(waiting.canChoose, false)
})

test('village, party, market and handoff selectors project roles, orders and terms', () => {
  const other = 'b'.repeat(64)
  const state = stateWith({
    game: {
      villages: {
        revision: 3,
        villages: {
          v1: {
            id: 'v1',
            name: 'Haven',
            founder_pk: pk,
            claim: [[10, 10]],
            policy_version: 1,
            policy: {
              admission_open: true,
              visitor_harvest: false,
              visitor_build: false,
              visitor_storage: false,
              visitor_door: false,
              steward_recovery_ticks: 100,
            },
            roles: { [pk]: 'Owner', [other]: 'Member' },
            membership_requests: [other],
            treasury: { wood: 4 },
            projects: {
              p1: {
                id: 'p1',
                definition_id: 'well',
                required: { wood: 2 },
                funded: { wood: 1 },
                status: 'Open',
              },
            },
          },
        },
      },
      parties: {
        revision: 1,
        parties: {
          p1: {
            id: 'p1',
            leader: pk,
            members: [pk],
            invited: [other],
            capacity: 4,
          },
        },
        membership: { [pk]: 'p1' },
      },
      markets: {
        m1: {
          id: 'm1',
          revision: 2,
          orders: {
            o1: {
              id: 'o1',
              market_id: 'm1',
              seller_pk: pk,
              escrow_bundle: { wood: 1 },
              want_bundle: { stone: 1 },
              quantity: 2,
              filled: 0,
              status: 'Open',
            },
          },
          accounts: { [pk]: { wood: 5 } },
        },
      },
      handoffs: {
        revision: 1,
        accounts: { [pk]: { items: { wood: 2 }, capacity: 10 } },
        offers: {
          h1: {
            terms: {
              id: 'h1',
              proposer: pk,
              counterparty: other,
              give: { wood: 1 },
              want: { stone: 1 },
            },
            proposer_sig: 'f'.repeat(128),
            status: 'Pending',
            version: 1,
          },
        },
      },
    },
  })

  const villages = selectVillages(state)
  assert.equal(villages.present, true)
  assert.equal(villages.villages[0].myRole, 'Owner')
  assert.equal(villages.villages[0].owner, pk)
  assert.equal(villages.villages[0].isMember, true)
  assert.equal(villages.villages[0].projects[0].id, 'p1')
  assert.deepEqual(villages.villages[0].membership_requests, [other])

  const parties = selectParties(state)
  assert.equal(parties.present, true)
  assert.equal(parties.myPartyId, 'p1')
  assert.deepEqual(parties.parties[0].members, [pk])

  const markets = selectMarkets(state)
  assert.equal(markets.present, true)
  assert.equal(markets.markets[0].orders?.o1.status, 'Open')
  assert.equal(markets.markets[0].accounts?.[pk]?.wood, 5)

  const handoffs = selectHandoffs(state)
  assert.equal(handoffs.present, true)
  assert.equal(handoffs.account?.items.wood, 2)
  assert.equal(handoffs.offers[0].id, 'h1')
  assert.equal(handoffs.offers[0].terms?.counterparty, other)
  assert.equal(handoffs.offers[0].proposer_sig?.length, 128)
})
