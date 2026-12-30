#!/usr/bin/env node
// Gameplay v1 content registry validator.
// Usage: node scripts/content/validate.ts [registry-dir]
// Prints a deterministic summary with a stable content digest; exits non-zero on invalid content.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const EXPECTED_FILES = [
  'biomes.json',
  'buildings.json',
  'items.json',
  'npcs.json',
  'quests.json',
  'recipes.json',
  'sites.json',
  'skills.json',
  'survival.json',
  'wildlife.json',
]

const REQUIRED_SKILLS = [
  'woodcutting',
  'mining',
  'farming',
  'construction',
  'crafting',
  'cooking',
  'exploration',
  'combat',
]
const EQUIPMENT_SLOTS = ['mainHand', 'offHand', 'head', 'body', 'legs', 'feet', 'accessory']
const ITEM_CATEGORIES = ['raw', 'refined', 'food', 'seed', 'tool', 'equipment', 'consumable']
const RARITIES = ['common', 'uncommon', 'rare', 'epic']
const BUILDING_CATEGORIES = ['station', 'storage', 'shelter', 'farm', 'structure', 'path']
const SURFACES = ['land', 'shore', 'water', 'any']
const SUPPORT_RULES = ['ground', 'adjacent_structure', 'none']
const SALVAGE_POLICIES = ['none', 'loss_only']
const BEHAVIORS = ['passive', 'territorial', 'hostile', 'decorative']
const BIOME_KINDS = ['starter', 'forest', 'highland', 'wetland', 'coast', 'cavern']
const NPC_ROLES = ['guide', 'merchant', 'steward']
const SERVICE_KINDS = ['guide', 'quest_board', 'trade']
const DIALOGUE_ACTIONS = [
  'close',
  'open_quest_board',
  'open_trades',
  'open_guide',
  'accept_quest',
  'deliver_quest',
]
const SCHEDULE_MODES = ['static_anchor', 'cosmetic_walk']
const INVENTORY_POLICIES = ['none', 'funded_stock', 'bounded_stock']
const MILESTONE_KINDS = ['yield_bonus', 'effort_reduction', 'unlock']
const UNLOCK_KINDS = ['recipe', 'building', 'site_template', 'npc']
const QUEST_SCOPES = ['player', 'party', 'settlement']
const REPEAT_POLICIES = ['once', 'repeatable']
const OBJECTIVE_KINDS = [
  'gather',
  'craft',
  'equip',
  'build',
  'plant',
  'tend',
  'harvest',
  'cook',
  'eat',
  'discover',
  'discover_biome',
  'visit',
  'deliver',
  'repair',
]
const EFFORT_COST_KEYS = [
  'gather',
  'mining',
  'build',
  'craft',
  'tend',
  'movementPer4Tiles',
  'sprintPer4Tiles',
  'combatMin',
  'combatMax',
]

export class ContentError extends Error {
  constructor(code, message, p = '') {
    super(p ? `${message} at ${p}` : message)
    this.name = 'ContentError'
    this.code = code
    this.path = p
  }
}

function fail(code, message, p = '') {
  throw new ContentError(code, message, p)
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function checkKeys(value, required, optional, p) {
  if (!isObj(value)) fail('SCHEMA', 'expected object', p)
  for (const key of required) {
    if (!(key in value)) fail('SCHEMA', `missing key ${key}`, p)
  }
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('SCHEMA', `unexpected key ${key}`, p)
  }
}

function checkString(value, p, min = 1, max = 200) {
  if (typeof value !== 'string') fail('SCHEMA', 'expected string', p)
  if (value.length < min || value.length > max) {
    fail('BOUNDS', `string length must be ${min}..${max}`, p)
  }
  if (!/^[\x20-\x7e]*$/.test(value)) fail('SCHEMA', 'string must be printable ASCII', p)
  return value
}

function checkId(value, p) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value) || value.length > 48) {
    fail('SCHEMA', 'expected stable snake_case id', p)
  }
  return value
}

function checkTextKey(value, p) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_.]*$/.test(value) || value.length > 80) {
    fail('SCHEMA', 'expected localization text key', p)
  }
  return value
}

function checkInt(value, p, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail('BOUNDS', `expected integer in ${min}..${max}`, p)
  }
  return value
}

function checkCost(value, p, max = 9999) {
  if (!Number.isInteger(value)) fail('BOUNDS', 'expected integer cost', p)
  if (value < 0) fail('NEGATIVE_COST', 'cost must not be negative', p)
  if (value === 0) fail('ZERO_COST', 'cost must be positive', p)
  if (value > max) fail('BOUNDS', `cost must be <= ${max}`, p)
  return value
}

function checkBool(value, p) {
  if (typeof value !== 'boolean') fail('SCHEMA', 'expected boolean', p)
  return value
}

function checkArray(value, p, min, max) {
  if (!Array.isArray(value)) fail('SCHEMA', 'expected array', p)
  if (value.length < min || value.length > max) {
    fail('BOUNDS', `array length must be ${min}..${max}`, p)
  }
  return value
}

function checkEnum(value, p, allowed) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    fail('SCHEMA', `expected one of ${allowed.join(', ')}`, p)
  }
  return value
}

function checkUnique(value, p, seen) {
  if (seen.has(value)) fail('UNIQUE_ID', `duplicate id ${value}`, p)
  if (typeof seen.add === 'function') seen.add(value)
  return value
}

function checkRef(map, value, p, kind = 'record') {
  if (!map.has(value)) fail('REFERENCE', `unknown ${kind} ${value}`, p)
  return map.get(value)
}

function uniqueItems(entries, key, p) {
  const seen = new Set()
  for (const entry of entries) {
    if (seen.has(entry[key])) fail('UNIQUE_ID', `duplicate ${key} ${entry[key]}`, p)
    seen.add(entry[key])
  }
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    const out = value.map(canonicalize)
    if (
      out.length > 0 &&
      out.every((entry) => isObj(entry) && typeof entry.id === 'string')
    ) {
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    }
    return out
  }
  if (isObj(value)) {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key])
    return out
  }
  return value
}

export function computeDigest(raw) {
  if (!isObj(raw) || !isObj(raw.manifest)) fail('SCHEMA', 'registry must have manifest')
  const clone = structuredClone(raw)
  delete clone.manifest.pinnedDigest
  if (Array.isArray(clone.manifest.files)) {
    clone.manifest.files = [...clone.manifest.files].sort()
  }
  const canonical = canonicalize(clone)
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

export function loadRegistry(dir = path.resolve('content/gameplay-v1')) {
  const manifestPath = path.join(dir, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (err) {
    fail('MISSING_FILE', `cannot read ${manifestPath}: ${err.message}`, manifestPath)
  }
  const files = {}
  for (const name of EXPECTED_FILES) {
    const filePath = path.join(dir, name)
    try {
      files[name] = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    } catch (err) {
      fail('MISSING_FILE', `cannot read ${filePath}: ${err.message}`, name)
    }
  }
  return { manifest, files }
}

function validateManifest(raw) {
  if (!isObj(raw)) fail('SCHEMA', 'registry must be an object')
  checkKeys(raw, ['manifest', 'files'], [], 'registry')
  const manifest = raw.manifest
  checkKeys(
    manifest,
    ['schema', 'contentVersion', 'registryVersion', 'digestAlgorithm', 'pinnedDigest', 'files'],
    [],
    'manifest',
  )
  if (manifest.schema !== 'freeworld.gameplay.manifest.v1') {
    fail('SCHEMA', 'unsupported manifest schema', 'manifest.schema')
  }
  const version = checkString(manifest.contentVersion, 'manifest.contentVersion', 1, 80)
  if (!/^gameplay-\d{4}-\d{2}-\d{2}\.\d+$/.test(version)) {
    fail('SCHEMA', 'contentVersion must look like gameplay-YYYY-MM-DD.N', 'manifest.contentVersion')
  }
  checkInt(manifest.registryVersion, 'manifest.registryVersion', 1, 100)
  if (manifest.digestAlgorithm !== 'sha256') {
    fail('SCHEMA', 'digestAlgorithm must be sha256', 'manifest.digestAlgorithm')
  }
  if (typeof manifest.pinnedDigest !== 'string' || !/^[0-9a-f]*$/.test(manifest.pinnedDigest)) {
    fail('SCHEMA', 'pinnedDigest must be lowercase hex', 'manifest.pinnedDigest')
  }
  checkArray(manifest.files, 'manifest.files', EXPECTED_FILES.length, EXPECTED_FILES.length)
  for (let i = 0; i < manifest.files.length; i++) {
    checkString(manifest.files[i], `manifest.files[${i}]`, 1, 64)
  }
  const listed = [...manifest.files].sort()
  if (JSON.stringify(listed) !== JSON.stringify(EXPECTED_FILES)) {
    fail('MANIFEST', 'manifest.files must list the expected content files', 'manifest.files')
  }
  if (!isObj(raw.files)) fail('SCHEMA', 'registry files must be an object', 'files')
  const actualKeys = Object.keys(raw.files).sort()
  if (JSON.stringify(actualKeys) !== JSON.stringify(EXPECTED_FILES)) {
    fail('MANIFEST', 'registry must contain exactly the manifest files', 'files')
  }
  for (const name of EXPECTED_FILES) {
    const file = raw.files[name]
    const p = `files["${name}"]`
    if (!isObj(file)) fail('SCHEMA', 'expected object', p)
    const schema = `freeworld.gameplay.v1.${name.replace(/\.json$/, '')}`
    if (file.schema !== schema) fail('SCHEMA', `expected schema ${schema}`, `${p}.schema`)
    if (file.contentVersion !== version) {
      fail('SCHEMA', 'file contentVersion must match manifest', `${p}.contentVersion`)
    }
  }
  return version
}

function parseItems(raw) {
  const file = raw.files['items.json']
  checkKeys(file, ['schema', 'contentVersion', 'items'], [], 'files["items.json"]')
  const list = checkArray(file.items, 'items', 1, 256)
  const map = new Map()
  const seen = new Set()
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    const p = `items[${i}]`
    checkKeys(
      item,
      ['id', 'name', 'category', 'maxStack', 'weight100', 'rarity', 'tags'],
      ['durabilityMax', 'equipmentSlot', 'toolType', 'toolTier', 'useEffect'],
      p,
    )
    checkId(item.id, `${p}.id`)
    checkUnique(item.id, `${p}.id`, seen)
    checkString(item.name, `${p}.name`, 1, 80)
    const category = checkEnum(item.category, `${p}.category`, ITEM_CATEGORIES)
    checkInt(item.maxStack, `${p}.maxStack`, 1, 64)
    checkInt(item.weight100, `${p}.weight100`, 1, 10000)
    checkEnum(item.rarity, `${p}.rarity`, RARITIES)
    const tags = checkArray(item.tags, `${p}.tags`, 1, 8)
    const tagSeen = new Set()
    for (let j = 0; j < tags.length; j++) {
      checkId(tags[j], `${p}.tags[${j}]`)
      checkUnique(tags[j], `${p}.tags[${j}]`, tagSeen)
    }
    if (category === 'tool') {
      if (!('durabilityMax' in item) || !('toolType' in item) || !('toolTier' in item)) {
        fail('SCHEMA', 'tools require durabilityMax, toolType and toolTier', p)
      }
      if (item.maxStack !== 1) fail('SCHEMA', 'tools must have maxStack 1', `${p}.maxStack`)
      if (item.equipmentSlot !== 'mainHand') {
        fail('SCHEMA', 'tools must equip in mainHand', `${p}.equipmentSlot`)
      }
      checkEnum(item.toolType, `${p}.toolType`, ['axe', 'pick'])
      checkInt(item.toolTier, `${p}.toolTier`, 1, 4)
      checkInt(item.durabilityMax, `${p}.durabilityMax`, 1, 10000)
    } else {
      for (const key of ['toolType', 'toolTier']) {
        if (key in item) fail('SCHEMA', `${key} is only valid on tools`, `${p}.${key}`)
      }
      if (category === 'equipment') {
        if (!('durabilityMax' in item) || !('equipmentSlot' in item)) {
          fail('SCHEMA', 'equipment requires durabilityMax and equipmentSlot', p)
        }
        if (item.maxStack !== 1) fail('SCHEMA', 'equipment must have maxStack 1', `${p}.maxStack`)
        checkEnum(item.equipmentSlot, `${p}.equipmentSlot`, EQUIPMENT_SLOTS)
        if (item.equipmentSlot === 'mainHand') {
          fail('SCHEMA', 'non-tool equipment cannot use mainHand', `${p}.equipmentSlot`)
        }
        checkInt(item.durabilityMax, `${p}.durabilityMax`, 1, 10000)
      } else {
        for (const key of ['durabilityMax', 'equipmentSlot']) {
          if (key in item) fail('SCHEMA', `${key} is only valid on tools/equipment`, `${p}.${key}`)
        }
      }
    }
    if (category === 'food' || category === 'consumable') {
      if (!('useEffect' in item)) fail('SCHEMA', 'food/consumables require useEffect', p)
      checkKeys(item.useEffect, [], ['hunger', 'hp', 'stamina'], `${p}.useEffect`)
      const keys = Object.keys(item.useEffect)
      if (keys.length === 0) fail('SCHEMA', 'useEffect must not be empty', `${p}.useEffect`)
      for (const key of keys) {
        checkInt(item.useEffect[key], `${p}.useEffect.${key}`, 1, 100)
      }
      if (category === 'food' && !('hunger' in item.useEffect)) {
        fail('SCHEMA', 'food must declare a hunger effect', `${p}.useEffect`)
      }
    } else if ('useEffect' in item) {
      fail('SCHEMA', 'only food/consumables may declare useEffect', `${p}.useEffect`)
    }
    map.set(item.id, item)
  }
  return map
}

function parseBuildings(raw, itemMap) {
  const file = raw.files['buildings.json']
  checkKeys(file, ['schema', 'contentVersion', 'buildings'], [], 'files["buildings.json"]')
  const list = checkArray(file.buildings, 'buildings', 1, 128)
  const map = new Map()
  const seen = new Set()
  for (let i = 0; i < list.length; i++) {
    const b = list[i]
    const p = `buildings[${i}]`
    checkKeys(
      b,
      [
        'id',
        'name',
        'category',
        'requiredMaterials',
        'footprintCells',
        'collisionCells',
        'foundationCells',
        'permittedSurface',
        'supportRule',
        'maxSlope',
        'stationTags',
        'storageSlots',
        'maxHp',
        'upgradeTo',
        'restSite',
      ],
      ['requiresStation'],
      p,
    )
    checkId(b.id, `${p}.id`)
    checkUnique(b.id, `${p}.id`, seen)
    checkString(b.name, `${p}.name`, 1, 80)
    const category = checkEnum(b.category, `${p}.category`, BUILDING_CATEGORIES)
    const mats = checkArray(b.requiredMaterials, `${p}.requiredMaterials`, 1, 8)
    const matIds = []
    for (let j = 0; j < mats.length; j++) {
      const mat = mats[j]
      const mp = `${p}.requiredMaterials[${j}]`
      checkKeys(mat, ['itemId', 'qty'], [], mp)
      checkId(mat.itemId, `${mp}.itemId`)
      checkRef(itemMap, mat.itemId, `${mp}.itemId`, 'item')
      checkCost(mat.qty, `${mp}.qty`, 64)
      matIds.push(mat.itemId)
    }
    if (new Set(matIds).size !== matIds.length) fail('UNIQUE_ID', 'duplicate material item', p)
    const readCells = (cells, cp, min) => {
      const arr = checkArray(cells, cp, min, 16)
      const cellSeen = new Set()
      for (let j = 0; j < arr.length; j++) {
        const cell = arr[j]
        const cellPath = `${cp}[${j}]`
        checkArray(cell, cellPath, 2, 2)
        checkInt(cell[0], `${cellPath}[0]`, -4, 4)
        checkInt(cell[1], `${cellPath}[1]`, -4, 4)
        const key = `${cell[0]},${cell[1]}`
        if (cellSeen.has(key)) fail('UNIQUE_ID', 'duplicate footprint cell', cellPath)
        cellSeen.add(key)
      }
      return cellSeen
    }
    const footprint = readCells(b.footprintCells, `${p}.footprintCells`, 1)
    if (!footprint.has('0,0')) fail('SCHEMA', 'footprintCells must include anchor [0,0]', p)
    const collision = readCells(b.collisionCells, `${p}.collisionCells`, 0)
    const foundation = readCells(b.foundationCells, `${p}.foundationCells`, 0)
    for (const key of collision) {
      if (!footprint.has(key)) fail('REFERENCE', `collision cell ${key} outside footprint`, p)
    }
    for (const key of foundation) {
      if (!footprint.has(key)) fail('REFERENCE', `foundation cell ${key} outside footprint`, p)
    }
    checkEnum(b.permittedSurface, `${p}.permittedSurface`, SURFACES)
    checkEnum(b.supportRule, `${p}.supportRule`, SUPPORT_RULES)
    checkInt(b.maxSlope, `${p}.maxSlope`, 0, 4)
    const stationTags = checkArray(b.stationTags, `${p}.stationTags`, 0, 4)
    const tagSeen = new Set()
    for (let j = 0; j < stationTags.length; j++) {
      checkId(stationTags[j], `${p}.stationTags[${j}]`)
      checkUnique(stationTags[j], `${p}.stationTags[${j}]`, tagSeen)
    }
    checkInt(b.storageSlots, `${p}.storageSlots`, 0, 100)
    if (category === 'storage' && b.storageSlots < 1) {
      fail('BOUNDS', 'storage buildings need storageSlots >= 1', `${p}.storageSlots`)
    }
    checkInt(b.maxHp, `${p}.maxHp`, 1, 10000)
    const upgrades = checkArray(b.upgradeTo, `${p}.upgradeTo`, 0, 4)
    const upgradeSeen = new Set()
    for (let j = 0; j < upgrades.length; j++) {
      checkId(upgrades[j], `${p}.upgradeTo[${j}]`)
      checkUnique(upgrades[j], `${p}.upgradeTo[${j}]`, upgradeSeen)
      if (upgrades[j] === b.id) fail('UPGRADE_CYCLE', 'building cannot upgrade to itself', p)
    }
    checkBool(b.restSite, `${p}.restSite`)
    if ('requiresStation' in b) checkId(b.requiresStation, `${p}.requiresStation`)
    map.set(b.id, b)
  }
  const stationMap = new Map()
  for (const b of map.values()) {
    for (const tag of b.stationTags) {
      if (!stationMap.has(tag)) stationMap.set(tag, new Set())
      stationMap.get(tag).add(b.id)
    }
  }
  for (const b of map.values()) {
    for (const target of b.upgradeTo) {
      checkRef(map, target, `buildings[${b.id}].upgradeTo`, 'building')
    }
    if ('requiresStation' in b) {
      if (!stationMap.has(b.requiresStation)) {
        fail('REFERENCE', `unknown station ${b.requiresStation}`, `buildings[${b.id}].requiresStation`)
      }
      if (b.stationTags.includes(b.requiresStation)) {
        fail(
          'REFERENCE',
          'building cannot require its own station tag',
          `buildings[${b.id}].requiresStation`,
        )
      }
    }
  }
  // Upgrade graph must be acyclic.
  const state = new Map()
  const visit = (id) => {
    const mark = state.get(id)
    if (mark === 1) fail('UPGRADE_CYCLE', 'building upgrade cycle', `buildings[${id}]`)
    if (mark === 2) return
    state.set(id, 1)
    for (const next of map.get(id).upgradeTo) visit(next)
    state.set(id, 2)
  }
  for (const id of map.keys()) visit(id)
  return { map, stationMap }
}

function parseSkills(raw) {
  const file = raw.files['skills.json']
  checkKeys(
    file,
    ['schema', 'contentVersion', 'maxLevel', 'xpThresholds', 'skills'],
    [],
    'files["skills.json"]',
  )
  const maxLevel = checkInt(file.maxLevel, 'skills.maxLevel', 2, 10)
  const thresholds = checkArray(file.xpThresholds, 'skills.xpThresholds', maxLevel, maxLevel)
  for (let i = 0; i < thresholds.length; i++) {
    checkInt(thresholds[i], `skills.xpThresholds[${i}]`, 0, 1000000)
    if (i === 0 && thresholds[i] !== 0) fail('BOUNDS', 'first xp threshold must be 0', 'skills.xpThresholds[0]')
    if (i > 0 && thresholds[i] <= thresholds[i - 1]) {
      fail('BOUNDS', 'xp thresholds must be strictly increasing', `skills.xpThresholds[${i}]`)
    }
  }
  const list = checkArray(file.skills, 'skills', 1, 16)
  const map = new Map()
  const seen = new Set()
  const milestoneSeen = new Set()
  for (let i = 0; i < list.length; i++) {
    const skill = list[i]
    const p = `skills[${i}]`
    checkKeys(skill, ['id', 'name', 'milestones'], [], p)
    checkId(skill.id, `${p}.id`)
    checkUnique(skill.id, `${p}.id`, seen)
    checkString(skill.name, `${p}.name`, 1, 80)
    const milestones = checkArray(skill.milestones, `${p}.milestones`, 1, 8)
    const levels = new Set()
    for (let j = 0; j < milestones.length; j++) {
      const m = milestones[j]
      const mp = `${p}.milestones[${j}]`
      checkKeys(
        m,
        ['id', 'level', 'kind'],
        ['target', 'amount', 'minCost', 'unlocks'],
        mp,
      )
      checkId(m.id, `${mp}.id`)
      checkUnique(m.id, `${mp}.id`, milestoneSeen)
      const level = checkInt(m.level, `${mp}.level`, 2, maxLevel)
      if (levels.has(level)) fail('UNIQUE_ID', 'duplicate milestone level', `${mp}.level`)
      levels.add(level)
      const kind = checkEnum(m.kind, `${mp}.kind`, MILESTONE_KINDS)
      if (kind === 'yield_bonus') {
        checkId(m.target, `${mp}.target`)
        checkInt(m.amount, `${mp}.amount`, 1, 3)
        if ('minCost' in m || 'unlocks' in m) {
          fail('SCHEMA', 'yield_bonus only allows target and amount', mp)
        }
      } else if (kind === 'effort_reduction') {
        checkString(m.target, `${mp}.target`, 1, 64)
        checkInt(m.amount, `${mp}.amount`, 1, 3)
        checkInt(m.minCost, `${mp}.minCost`, 1, 50)
        if ('unlocks' in m) fail('SCHEMA', 'effort_reduction does not allow unlocks', mp)
      } else {
        const unlocks = checkArray(m.unlocks, `${mp}.unlocks`, 1, 4)
        for (let k = 0; k < unlocks.length; k++) {
          const unlock = unlocks[k]
          const up = `${mp}.unlocks[${k}]`
          checkKeys(unlock, ['kind', 'id'], [], up)
          checkEnum(unlock.kind, `${up}.kind`, UNLOCK_KINDS)
          checkId(unlock.id, `${up}.id`)
        }
        if ('target' in m || 'amount' in m || 'minCost' in m) {
          fail('SCHEMA', 'unlock milestone only allows unlocks', mp)
        }
      }
    }
    map.set(skill.id, skill)
  }
  for (const required of REQUIRED_SKILLS) {
    if (!map.has(required)) fail('REFERENCE', `missing required skill ${required}`, 'skills')
  }
  return { maxLevel, thresholds, map }
}

function parseRecipes(raw, itemMap) {
  const file = raw.files['recipes.json']
  checkKeys(file, ['schema', 'contentVersion', 'recipes'], [], 'files["recipes.json"]')
  const list = checkArray(file.recipes, 'recipes', 1, 256)
  const map = new Map()
  const seen = new Set()
  for (let i = 0; i < list.length; i++) {
    const r = list[i]
    const p = `recipes[${i}]`
    checkKeys(
      r,
      [
        'id',
        'name',
        'station',
        'inputs',
        'outputs',
        'effortCost',
        'skillId',
        'xp',
        'actionStages',
        'salvagePolicy',
      ],
      ['alternateStations', 'skillReq', 'toolRequired', 'recyclable'],
      p,
    )
    checkId(r.id, `${p}.id`)
    checkUnique(r.id, `${p}.id`, seen)
    checkString(r.name, `${p}.name`, 1, 80)
    checkId(r.station, `${p}.station`)
    if ('alternateStations' in r) {
      const alts = checkArray(r.alternateStations, `${p}.alternateStations`, 0, 4)
      const altSeen = new Set()
      for (let j = 0; j < alts.length; j++) {
        checkId(alts[j], `${p}.alternateStations[${j}]`)
        if (alts[j] === r.station) fail('SCHEMA', 'alternate station duplicates primary station', p)
        checkUnique(alts[j], `${p}.alternateStations[${j}]`, altSeen)
      }
    }
    const readItems = (entries, key, ep) => {
      const arr = checkArray(entries, ep, 1, 4)
      const seenItems = new Set()
      for (let j = 0; j < arr.length; j++) {
        const entry = arr[j]
        const itemP = `${ep}[${j}]`
        checkKeys(entry, ['itemId', 'qty'], [], itemP)
        checkId(entry.itemId, `${itemP}.itemId`)
        checkRef(itemMap, entry.itemId, `${itemP}.itemId`, 'item')
        checkCost(entry.qty, `${itemP}.qty`, 64)
        if (seenItems.has(entry.itemId)) fail('UNIQUE_ID', 'duplicate recipe item', `${itemP}.itemId`)
        seenItems.add(entry.itemId)
        if (key === 'outputs' && entry.qty > itemMap.get(entry.itemId).maxStack) {
          fail('BOUNDS', 'recipe output exceeds item maxStack', `${itemP}.qty`)
        }
      }
      return arr
    }
    const inputs = readItems(r.inputs, 'inputs', `${p}.inputs`)
    const outputs = readItems(r.outputs, 'outputs', `${p}.outputs`)
    for (const input of inputs) {
      if (outputs.some((output) => output.itemId === input.itemId)) {
        fail('RECIPE_CYCLE', 'recipe cannot input and output the same item', p)
      }
    }
    checkInt(r.effortCost, `${p}.effortCost`, 1, 100)
    checkId(r.skillId, `${p}.skillId`)
    checkInt(r.xp, `${p}.xp`, 0, 50)
    checkInt(r.actionStages, `${p}.actionStages`, 1, 4)
    checkEnum(r.salvagePolicy, `${p}.salvagePolicy`, SALVAGE_POLICIES)
    if ('recyclable' in r) checkBool(r.recyclable, `${p}.recyclable`)
    if ('skillReq' in r) {
      checkKeys(r.skillReq, ['skillId', 'level'], [], `${p}.skillReq`)
      checkId(r.skillReq.skillId, `${p}.skillReq.skillId`)
      checkInt(r.skillReq.level, `${p}.skillReq.level`, 1, 10)
    }
    if ('toolRequired' in r) {
      checkKeys(r.toolRequired, ['toolType', 'minTier'], [], `${p}.toolRequired`)
      checkEnum(r.toolRequired.toolType, `${p}.toolRequired.toolType`, ['axe', 'pick'])
      checkInt(r.toolRequired.minTier, `${p}.toolRequired.minTier`, 1, 4)
    }
    map.set(r.id, r)
  }
  return map
}

function parseSurvival(raw, itemMap) {
  const file = raw.files['survival.json']
  checkKeys(file, ['schema', 'contentVersion', 'tuning', 'foods'], [], 'files["survival.json"]')
  const t = file.tuning
  checkKeys(
    t,
    [
      'maxHp',
      'maxHunger',
      'maxStamina',
      'startingHp',
      'startingHunger',
      'startingStamina',
      'effortPerHungerPoint',
      'starveHpCostPerAction',
      'foodActionEffort',
      'effortCosts',
      'rest',
      'respawn',
      'farm',
      'healing',
    ],
    [],
    'survival.tuning',
  )
  const maxHp = checkInt(t.maxHp, 'survival.tuning.maxHp', 1, 1000)
  const maxHunger = checkInt(t.maxHunger, 'survival.tuning.maxHunger', 1, 1000)
  const maxStamina = checkInt(t.maxStamina, 'survival.tuning.maxStamina', 1, 1000)
  checkInt(t.startingHp, 'survival.tuning.startingHp', 0, maxHp)
  checkInt(t.startingHunger, 'survival.tuning.startingHunger', 0, maxHunger)
  checkInt(t.startingStamina, 'survival.tuning.startingStamina', 0, maxStamina)
  checkInt(t.effortPerHungerPoint, 'survival.tuning.effortPerHungerPoint', 1, 100)
  checkInt(t.starveHpCostPerAction, 'survival.tuning.starveHpCostPerAction', 1, 100)
  checkInt(t.foodActionEffort, 'survival.tuning.foodActionEffort', 1, 50)
  checkKeys(t.effortCosts, EFFORT_COST_KEYS, [], 'survival.tuning.effortCosts')
  for (const key of EFFORT_COST_KEYS) {
    checkInt(t.effortCosts[key], `survival.tuning.effortCosts.${key}`, 1, 100)
  }
  if (t.effortCosts.combatMin > t.effortCosts.combatMax) {
    fail('BOUNDS', 'combatMin must be <= combatMax', 'survival.tuning.effortCosts')
  }
  checkKeys(
    t.rest,
    ['buildingIds', 'rationItemIds', 'staminaRestore', 'hpRestore', 'effortCost', 'cooldownEffort'],
    [],
    'survival.tuning.rest',
  )
  const restBuildings = checkArray(t.rest.buildingIds, 'survival.tuning.rest.buildingIds', 1, 8)
  for (let i = 0; i < restBuildings.length; i++) {
    checkId(restBuildings[i], `survival.tuning.rest.buildingIds[${i}]`)
  }
  uniqueItems(restBuildings.map((id) => ({ id })), 'id', 'survival.tuning.rest.buildingIds')
  const rations = checkArray(t.rest.rationItemIds, 'survival.tuning.rest.rationItemIds', 1, 8)
  for (let i = 0; i < rations.length; i++) {
    checkId(rations[i], `survival.tuning.rest.rationItemIds[${i}]`)
    checkRef(itemMap, rations[i], `survival.tuning.rest.rationItemIds[${i}]`, 'item')
  }
  uniqueItems(rations.map((id) => ({ id })), 'id', 'survival.tuning.rest.rationItemIds')
  checkInt(t.rest.staminaRestore, 'survival.tuning.rest.staminaRestore', 1, 1000)
  checkInt(t.rest.hpRestore, 'survival.tuning.rest.hpRestore', 0, 1000)
  checkInt(t.rest.effortCost, 'survival.tuning.rest.effortCost', 1, 100)
  checkInt(t.rest.cooldownEffort, 'survival.tuning.rest.cooldownEffort', 0, 10000)
  checkKeys(
    t.respawn,
    ['hp', 'hunger', 'stamina', 'durabilityLossPercent', 'dropInventory', 'xpPenalty', 'effortCooldown'],
    [],
    'survival.tuning.respawn',
  )
  checkInt(t.respawn.hp, 'survival.tuning.respawn.hp', 0, maxHp)
  checkInt(t.respawn.hunger, 'survival.tuning.respawn.hunger', 0, maxHunger)
  checkInt(t.respawn.stamina, 'survival.tuning.respawn.stamina', 0, maxStamina)
  checkInt(t.respawn.durabilityLossPercent, 'survival.tuning.respawn.durabilityLossPercent', 0, 100)
  checkBool(t.respawn.dropInventory, 'survival.tuning.respawn.dropInventory')
  if (t.respawn.dropInventory) {
    fail('SCHEMA', 'MVP respawn must not drop the full inventory', 'survival.tuning.respawn')
  }
  checkInt(t.respawn.xpPenalty, 'survival.tuning.respawn.xpPenalty', 0, 1000)
  checkInt(t.respawn.effortCooldown, 'survival.tuning.respawn.effortCooldown', 0, 10000)
  checkKeys(
    t.farm,
    [
      'buildingId',
      'stages',
      'careEffort',
      'waterItemId',
      'waterPerCare',
      'harvestItemId',
      'harvestQuantity',
      'seedItemId',
      'seedReturn',
      'harvestEffort',
    ],
    [],
    'survival.tuning.farm',
  )
  checkId(t.farm.buildingId, 'survival.tuning.farm.buildingId')
  checkInt(t.farm.stages, 'survival.tuning.farm.stages', 2, 8)
  checkInt(t.farm.careEffort, 'survival.tuning.farm.careEffort', 1, 50)
  checkId(t.farm.waterItemId, 'survival.tuning.farm.waterItemId')
  checkRef(itemMap, t.farm.waterItemId, 'survival.tuning.farm.waterItemId', 'item')
  checkInt(t.farm.waterPerCare, 'survival.tuning.farm.waterPerCare', 1, 8)
  checkId(t.farm.harvestItemId, 'survival.tuning.farm.harvestItemId')
  checkRef(itemMap, t.farm.harvestItemId, 'survival.tuning.farm.harvestItemId', 'item')
  checkInt(t.farm.harvestQuantity, 'survival.tuning.farm.harvestQuantity', 1, 64)
  checkId(t.farm.seedItemId, 'survival.tuning.farm.seedItemId')
  checkRef(itemMap, t.farm.seedItemId, 'survival.tuning.farm.seedItemId', 'item')
  checkInt(t.farm.seedReturn, 'survival.tuning.farm.seedReturn', 1, 64)
  checkInt(t.farm.harvestEffort, 'survival.tuning.farm.harvestEffort', 1, 50)
  checkKeys(t.healing, ['bandageItemId', 'bandageHeal'], [], 'survival.tuning.healing')
  checkId(t.healing.bandageItemId, 'survival.tuning.healing.bandageItemId')
  checkRef(itemMap, t.healing.bandageItemId, 'survival.tuning.healing.bandageItemId', 'item')
  checkInt(t.healing.bandageHeal, 'survival.tuning.healing.bandageHeal', 1, 100)

  const foods = checkArray(file.foods, 'survival.foods', 1, 32)
  const foodMap = new Map()
  const foodItems = new Set()
  for (let i = 0; i < foods.length; i++) {
    const food = foods[i]
    const p = `survival.foods[${i}]`
    checkKeys(food, ['id', 'itemId', 'hunger', 'hp', 'stamina'], [], p)
    checkId(food.id, `${p}.id`)
    checkUnique(food.id, `${p}.id`, foodMap)
    checkId(food.itemId, `${p}.itemId`)
    checkUnique(food.itemId, `${p}.itemId`, foodItems)
    checkInt(food.hunger, `${p}.hunger`, 0, 100)
    checkInt(food.hp, `${p}.hp`, 0, 100)
    checkInt(food.stamina, `${p}.stamina`, 0, 100)
    if (food.hunger + food.hp + food.stamina === 0) {
      fail('ZERO_COST', 'food must restore at least one stat', p)
    }
    if (food.hunger < 1) fail('BOUNDS', 'food must restore hunger', `${p}.hunger`)
    const item = checkRef(itemMap, food.itemId, `${p}.itemId`, 'item')
    if (item.category !== 'food') fail('REFERENCE', 'food def must reference a food item', p)
    const effect = item.useEffect
    for (const key of ['hunger', 'hp', 'stamina']) {
      if ((effect[key] ?? 0) !== food[key]) {
        fail('REFERENCE', `food ${key} must match item useEffect`, `${p}.${key}`)
      }
    }
    foodMap.set(food.id, food)
  }
  for (const id of rations) {
    const item = itemMap.get(id)
    if (item.category !== 'food') fail('REFERENCE', 'ration must be a food item', 'survival.tuning.rest')
  }
  const bandage = itemMap.get(t.healing.bandageItemId)
  if ((bandage.useEffect?.hp ?? 0) !== t.healing.bandageHeal) {
    fail('REFERENCE', 'bandage heal must match item useEffect.hp', 'survival.tuning.healing')
  }
  return { tuning: t, foods: foodMap }
}

function parseBiomes(raw, itemMap) {
  const file = raw.files['biomes.json']
  checkKeys(file, ['schema', 'contentVersion', 'biomes', 'resources'], [], 'files["biomes.json"]')
  const biomeList = checkArray(file.biomes, 'biomes', 1, 32)
  const biomes = new Map()
  for (let i = 0; i < biomeList.length; i++) {
    const b = biomeList[i]
    const p = `biomes[${i}]`
    checkKeys(b, ['id', 'name', 'kind', 'tier'], [], p)
    checkId(b.id, `${p}.id`)
    checkUnique(b.id, `${p}.id`, biomes)
    checkString(b.name, `${p}.name`, 1, 80)
    checkEnum(b.kind, `${p}.kind`, BIOME_KINDS)
    checkInt(b.tier, `${p}.tier`, 0, 4)
    biomes.set(b.id, b)
  }
  const resList = checkArray(file.resources, 'biomes.resources', 1, 128)
  const resources = new Map()
  const biomeCoverage = new Map()
  for (let i = 0; i < resList.length; i++) {
    const r = resList[i]
    const p = `biomes.resources[${i}]`
    checkKeys(
      r,
      [
        'id',
        'name',
        'biomes',
        'yields',
        'skillId',
        'xp',
        'staminaCost',
        'renewable',
        'maxPerChunk',
      ],
      ['toolType', 'minToolTier', 'renewalEffort'],
      p,
    )
    checkId(r.id, `${p}.id`)
    checkUnique(r.id, `${p}.id`, resources)
    checkString(r.name, `${p}.name`, 1, 80)
    const rb = checkArray(r.biomes, `${p}.biomes`, 1, 6)
    const rbSeen = new Set()
    for (let j = 0; j < rb.length; j++) {
      checkId(rb[j], `${p}.biomes[${j}]`)
      checkRef(biomes, rb[j], `${p}.biomes[${j}]`, 'biome')
      checkUnique(rb[j], `${p}.biomes[${j}]`, rbSeen)
      biomeCoverage.set(rb[j], (biomeCoverage.get(rb[j]) ?? 0) + 1)
    }
    const yields = checkArray(r.yields, `${p}.yields`, 1, 4)
    const yieldSeen = new Set()
    for (let j = 0; j < yields.length; j++) {
      const y = yields[j]
      const yp = `${p}.yields[${j}]`
      checkKeys(y, ['itemId', 'qty'], [], yp)
      checkId(y.itemId, `${yp}.itemId`)
      checkRef(itemMap, y.itemId, `${yp}.itemId`, 'item')
      checkCost(y.qty, `${yp}.qty`, 64)
      if (y.qty > itemMap.get(y.itemId).maxStack) {
        fail('BOUNDS', 'resource yield exceeds item maxStack', `${yp}.qty`)
      }
      checkUnique(y.itemId, `${yp}.itemId`, yieldSeen)
    }
    checkId(r.skillId, `${p}.skillId`)
    checkInt(r.xp, `${p}.xp`, 0, 20)
    checkInt(r.staminaCost, `${p}.staminaCost`, 1, 50)
    checkBool(r.renewable, `${p}.renewable`)
    checkInt(r.maxPerChunk, `${p}.maxPerChunk`, 1, 32)
    if ('toolType' in r) {
      checkEnum(r.toolType, `${p}.toolType`, ['axe', 'pick'])
      if (!('minToolTier' in r)) fail('SCHEMA', 'toolType requires minToolTier', p)
      checkInt(r.minToolTier, `${p}.minToolTier`, 0, 4)
    } else if ('minToolTier' in r) {
      fail('SCHEMA', 'minToolTier requires toolType', p)
    }
    if (r.renewable) {
      if (!('renewalEffort' in r)) fail('SCHEMA', 'renewable resources require renewalEffort', p)
      checkInt(r.renewalEffort, `${p}.renewalEffort`, 1, 1000)
    } else if ('renewalEffort' in r) {
      fail('SCHEMA', 'nonrenewable resources must not declare renewalEffort', p)
    }
    resources.set(r.id, r)
  }
  for (const biomeId of biomes.keys()) {
    if (!biomeCoverage.has(biomeId)) {
      fail('REFERENCE', `biome ${biomeId} has no resource node`, 'biomes.resources')
    }
  }
  return { biomes, resources }
}

function parseWildlife(raw, itemMap) {
  const file = raw.files['wildlife.json']
  checkKeys(
    file,
    ['schema', 'contentVersion', 'wildlife', 'encounterTemplates'],
    [],
    'files["wildlife.json"]',
  )
  const wildList = checkArray(file.wildlife, 'wildlife', 1, 64)
  const wildlife = new Map()
  for (let i = 0; i < wildList.length; i++) {
    const w = wildList[i]
    const p = `wildlife[${i}]`
    checkKeys(
      w,
      [
        'id',
        'name',
        'species',
        'behavior',
        'biomes',
        'maxPerChunk',
        'maxPerRegion',
        'hp',
        'damageMin',
        'damageMax',
        'drops',
        'skillId',
        'xp',
      ],
      ['encounterTemplateId'],
      p,
    )
    checkId(w.id, `${p}.id`)
    checkUnique(w.id, `${p}.id`, wildlife)
    checkString(w.name, `${p}.name`, 1, 80)
    checkId(w.species, `${p}.species`)
    checkEnum(w.behavior, `${p}.behavior`, BEHAVIORS)
    const biomes = checkArray(w.biomes, `${p}.biomes`, 1, 6)
    for (let j = 0; j < biomes.length; j++) checkId(biomes[j], `${p}.biomes[${j}]`)
    uniqueItems(biomes.map((id) => ({ id })), 'id', `${p}.biomes`)
    checkInt(w.maxPerChunk, `${p}.maxPerChunk`, 1, 16)
    checkInt(w.maxPerRegion, `${p}.maxPerRegion`, w.maxPerChunk, 256)
    checkInt(w.hp, `${p}.hp`, 1, 1000)
    checkInt(w.damageMin, `${p}.damageMin`, 0, 100)
    checkInt(w.damageMax, `${p}.damageMax`, w.damageMin, 100)
    if (w.behavior === 'passive' && w.damageMax > 0) {
      fail('BOUNDS', 'passive wildlife must not deal damage', `${p}.damageMax`)
    }
    const drops = checkArray(w.drops, `${p}.drops`, 0, 4)
    const dropSeen = new Set()
    for (let j = 0; j < drops.length; j++) {
      const d = drops[j]
      const dp = `${p}.drops[${j}]`
      checkKeys(d, ['itemId', 'qty'], [], dp)
      checkId(d.itemId, `${dp}.itemId`)
      checkRef(itemMap, d.itemId, `${dp}.itemId`, 'item')
      checkCost(d.qty, `${dp}.qty`, 64)
      checkUnique(d.itemId, `${dp}.itemId`, dropSeen)
    }
    checkId(w.skillId, `${p}.skillId`)
    checkInt(w.xp, `${p}.xp`, 0, 50)
    if ('encounterTemplateId' in w) checkId(w.encounterTemplateId, `${p}.encounterTemplateId`)
    wildlife.set(w.id, w)
  }
  const encList = checkArray(file.encounterTemplates, 'wildlife.encounterTemplates', 1, 64)
  const encounters = new Map()
  for (let i = 0; i < encList.length; i++) {
    const e = encList[i]
    const p = `wildlife.encounterTemplates[${i}]`
    checkKeys(
      e,
      ['id', 'name', 'wildlifeId', 'hp', 'maxTurns', 'maxParticipants', 'rewardItems', 'skillId', 'xp'],
      [],
      p,
    )
    checkId(e.id, `${p}.id`)
    checkUnique(e.id, `${p}.id`, encounters)
    checkString(e.name, `${p}.name`, 1, 80)
    if (e.wildlifeId !== null) checkId(e.wildlifeId, `${p}.wildlifeId`)
    checkInt(e.hp, `${p}.hp`, 1, 1000)
    checkInt(e.maxTurns, `${p}.maxTurns`, 1, 24)
    checkInt(e.maxParticipants, `${p}.maxParticipants`, 1, 4)
    const rewards = checkArray(e.rewardItems, `${p}.rewardItems`, 0, 4)
    for (let j = 0; j < rewards.length; j++) {
      const r = rewards[j]
      const rp = `${p}.rewardItems[${j}]`
      checkKeys(r, ['itemId', 'qty'], [], rp)
      checkId(r.itemId, `${rp}.itemId`)
      checkRef(itemMap, r.itemId, `${rp}.itemId`, 'item')
      checkCost(r.qty, `${rp}.qty`, 64)
    }
    checkId(e.skillId, `${p}.skillId`)
    checkInt(e.xp, `${p}.xp`, 0, 100)
    encounters.set(e.id, e)
  }
  for (const w of wildlife.values()) {
    if ('encounterTemplateId' in w) {
      checkRef(encounters, w.encounterTemplateId, `wildlife[${w.id}].encounterTemplateId`, 'encounter template')
    }
  }
  for (const e of encounters.values()) {
    if (e.wildlifeId !== null) {
      const w = checkRef(wildlife, e.wildlifeId, `encounterTemplate[${e.id}].wildlifeId`, 'wildlife')
      if (w.behavior === 'decorative') {
        fail('REFERENCE', 'encounter template cannot bind decorative wildlife', `encounterTemplate[${e.id}]`)
      }
    }
  }
  return { wildlife, encounters }
}

function parseNpcs(raw, itemMap) {
  const file = raw.files['npcs.json']
  checkKeys(file, ['schema', 'contentVersion', 'npcs'], [], 'files["npcs.json"]')
  const list = checkArray(file.npcs, 'npcs', 1, 64)
  const npcs = new Map()
  for (let i = 0; i < list.length; i++) {
    const npc = list[i]
    const p = `npcs[${i}]`
    checkKeys(
      npc,
      ['id', 'name', 'role', 'services', 'dialogue', 'scheduleMode', 'inventoryPolicy'],
      [],
      p,
    )
    checkId(npc.id, `${p}.id`)
    checkUnique(npc.id, `${p}.id`, npcs)
    checkString(npc.name, `${p}.name`, 1, 80)
    checkEnum(npc.role, `${p}.role`, NPC_ROLES)
    const services = checkArray(npc.services, `${p}.services`, 1, 4)
    let hasTrade = false
    for (let j = 0; j < services.length; j++) {
      const service = services[j]
      const sp = `${p}.services[${j}]`
      checkKeys(service, ['kind'], ['trades'], sp)
      checkEnum(service.kind, `${sp}.kind`, SERVICE_KINDS)
      if (service.kind === 'trade') {
        hasTrade = true
        const trades = checkArray(service.trades, `${sp}.trades`, 1, 8)
        const tradeSeen = new Set()
        for (let k = 0; k < trades.length; k++) {
          const trade = trades[k]
          const tp = `${sp}.trades[${k}]`
          checkKeys(
            trade,
            ['id', 'giveItemId', 'giveQty', 'receiveItemId', 'receiveQty', 'stockLimit'],
            [],
            tp,
          )
          checkId(trade.id, `${tp}.id`)
          checkUnique(trade.id, `${tp}.id`, tradeSeen)
          checkId(trade.giveItemId, `${tp}.giveItemId`)
          checkId(trade.receiveItemId, `${tp}.receiveItemId`)
          if (trade.giveItemId === trade.receiveItemId) {
            fail('REFERENCE', 'trade must exchange different items', tp)
          }
          checkRef(itemMap, trade.giveItemId, `${tp}.giveItemId`, 'item')
          checkRef(itemMap, trade.receiveItemId, `${tp}.receiveItemId`, 'item')
          checkCost(trade.giveQty, `${tp}.giveQty`, 64)
          checkCost(trade.receiveQty, `${tp}.receiveQty`, 64)
          checkInt(trade.stockLimit, `${tp}.stockLimit`, 1, 1000)
        }
      } else if ('trades' in service) {
        fail('SCHEMA', 'only trade services may declare trades', sp)
      }
    }
    const policy = checkEnum(npc.inventoryPolicy, `${p}.inventoryPolicy`, INVENTORY_POLICIES)
    if (hasTrade && policy === 'none') {
      fail('SCHEMA', 'trade merchants need a stocked inventory policy', `${p}.inventoryPolicy`)
    }
    if (!hasTrade && policy !== 'none') {
      fail('SCHEMA', 'non-trade NPCs must use inventoryPolicy none', `${p}.inventoryPolicy`)
    }
    checkEnum(npc.scheduleMode, `${p}.scheduleMode`, SCHEDULE_MODES)
    const d = npc.dialogue
    const dp = `${p}.dialogue`
    checkKeys(d, ['entry', 'nodes'], [], dp)
    checkId(d.entry, `${dp}.entry`)
    const nodes = checkArray(d.nodes, `${dp}.nodes`, 1, 16)
    const nodeIds = new Set()
    for (let j = 0; j < nodes.length; j++) {
      const node = nodes[j]
      const np = `${dp}.nodes[${j}]`
      checkKeys(node, ['id', 'textKey', 'options'], [], np)
      checkId(node.id, `${np}.id`)
      checkUnique(node.id, `${np}.id`, nodeIds)
      checkTextKey(node.textKey, `${np}.textKey`)
      const options = checkArray(node.options, `${np}.options`, 1, 6)
      const optionIds = new Set()
      for (let k = 0; k < options.length; k++) {
        const option = options[k]
        const op = `${np}.options[${k}]`
        checkKeys(option, ['id', 'action', 'next'], [], op)
        checkId(option.id, `${op}.id`)
        checkUnique(option.id, `${op}.id`, optionIds)
        checkEnum(option.action, `${op}.action`, DIALOGUE_ACTIONS)
        if (option.next !== null) checkId(option.next, `${op}.next`)
      }
    }
    if (!nodeIds.has(d.entry)) fail('REFERENCE', 'dialogue entry node missing', `${dp}.entry`)
    for (let j = 0; j < nodes.length; j++) {
      for (let k = 0; k < nodes[j].options.length; k++) {
        const next = nodes[j].options[k].next
        if (next !== null && !nodeIds.has(next)) {
          fail('REFERENCE', `unknown dialogue node ${next}`, `${dp}.nodes[${j}].options[${k}].next`)
        }
      }
    }
    npcs.set(npc.id, npc)
  }
  return npcs
}

function parseSites(raw, biomeMap, resourceMap, npcMap, encounterMap) {
  const file = raw.files['sites.json']
  checkKeys(file, ['schema', 'contentVersion', 'sites'], [], 'files["sites.json"]')
  const list = checkArray(file.sites, 'sites', 1, 64)
  const sites = new Map()
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    const p = `sites[${i}]`
    checkKeys(
      s,
      [
        'id',
        'name',
        'biomes',
        'minDistance',
        'footprint',
        'discoveryRadius',
        'safeZone',
        'serviceNpcTemplates',
        'resourceSpawns',
      ],
      ['encounterTemplateId'],
      p,
    )
    checkId(s.id, `${p}.id`)
    checkUnique(s.id, `${p}.id`, sites)
    checkString(s.name, `${p}.name`, 1, 80)
    const biomes = checkArray(s.biomes, `${p}.biomes`, 1, 6)
    for (let j = 0; j < biomes.length; j++) {
      checkId(biomes[j], `${p}.biomes[${j}]`)
      checkRef(biomeMap, biomes[j], `${p}.biomes[${j}]`, 'biome')
    }
    uniqueItems(biomes.map((id) => ({ id })), 'id', `${p}.biomes`)
    checkInt(s.minDistance, `${p}.minDistance`, 16, 1000)
    checkKeys(s.footprint, ['width', 'depth'], [], `${p}.footprint`)
    checkInt(s.footprint.width, `${p}.footprint.width`, 1, 8)
    checkInt(s.footprint.depth, `${p}.footprint.depth`, 1, 8)
    checkInt(s.discoveryRadius, `${p}.discoveryRadius`, 1, 32)
    checkBool(s.safeZone, `${p}.safeZone`)
    const npcs = checkArray(s.serviceNpcTemplates, `${p}.serviceNpcTemplates`, 0, 8)
    for (let j = 0; j < npcs.length; j++) {
      checkId(npcs[j], `${p}.serviceNpcTemplates[${j}]`)
      checkRef(npcMap, npcs[j], `${p}.serviceNpcTemplates[${j}]`, 'npc')
    }
    uniqueItems(npcs.map((id) => ({ id })), 'id', `${p}.serviceNpcTemplates`)
    const spawns = checkArray(s.resourceSpawns, `${p}.resourceSpawns`, 0, 8)
    const spawnSeen = new Set()
    for (let j = 0; j < spawns.length; j++) {
      const spawn = spawns[j]
      const sp = `${p}.resourceSpawns[${j}]`
      checkKeys(spawn, ['resourceId', 'minCount', 'maxCount'], [], sp)
      checkId(spawn.resourceId, `${sp}.resourceId`)
      checkRef(resourceMap, spawn.resourceId, `${sp}.resourceId`, 'resource')
      checkUnique(spawn.resourceId, `${sp}.resourceId`, spawnSeen)
      checkInt(spawn.minCount, `${sp}.minCount`, 1, 64)
      checkInt(spawn.maxCount, `${sp}.maxCount`, spawn.minCount, 64)
    }
    if ('encounterTemplateId' in s) {
      checkId(s.encounterTemplateId, `${p}.encounterTemplateId`)
      checkRef(encounterMap, s.encounterTemplateId, `${p}.encounterTemplateId`, 'encounter template')
      if (s.safeZone) fail('SCHEMA', 'safe zone site cannot spawn an encounter', p)
    }
    sites.set(s.id, s)
  }
  return sites
}

function parseQuests(raw, itemMap, recipeMap, buildingMap, siteMap, biomeMap, npcMap) {
  const file = raw.files['quests.json']
  checkKeys(file, ['schema', 'contentVersion', 'quests'], [], 'files["quests.json"]')
  const list = checkArray(file.quests, 'quests', 1, 128)
  const quests = new Map()
  for (let i = 0; i < list.length; i++) {
    const q = list[i]
    const p = `quests[${i}]`
    checkKeys(
      q,
      [
        'id',
        'version',
        'title',
        'prerequisites',
        'objectives',
        'rewardBundle',
        'scope',
        'repeatPolicy',
        'sourceNpcOrBoard',
      ],
      ['rewardPoolCap'],
      p,
    )
    checkId(q.id, `${p}.id`)
    checkUnique(q.id, `${p}.id`, quests)
    checkInt(q.version, `${p}.version`, 1, 100)
    checkString(q.title, `${p}.title`, 1, 120)
    const prereqs = checkArray(q.prerequisites, `${p}.prerequisites`, 0, 16)
    for (let j = 0; j < prereqs.length; j++) checkId(prereqs[j], `${p}.prerequisites[${j}]`)
    uniqueItems(prereqs.map((id) => ({ id })), 'id', `${p}.prerequisites`)
    if (prereqs.includes(q.id)) fail('QUEST_CYCLE', 'quest cannot require itself', p)
    const objectives = checkArray(q.objectives, `${p}.objectives`, 1, 16)
    const objIds = new Set()
    for (let j = 0; j < objectives.length; j++) {
      const obj = objectives[j]
      const op = `${p}.objectives[${j}]`
      checkKeys(obj, ['id', 'kind', 'target', 'count'], ['itemId'], op)
      checkId(obj.id, `${op}.id`)
      checkUnique(obj.id, `${op}.id`, objIds)
      const kind = checkEnum(obj.kind, `${op}.kind`, OBJECTIVE_KINDS)
      checkId(obj.target, `${op}.target`)
      checkInt(obj.count, `${op}.count`, 1, 999)
      if (kind === 'deliver') {
        if (!('itemId' in obj)) fail('SCHEMA', 'deliver objective requires itemId', op)
        checkId(obj.itemId, `${op}.itemId`)
        checkRef(itemMap, obj.itemId, `${op}.itemId`, 'item')
        checkRef(npcMap, obj.target, `${op}.target`, 'npc')
      } else {
        if ('itemId' in obj) fail('SCHEMA', 'only deliver objectives may set itemId', op)
        if (kind === 'gather' || kind === 'harvest' || kind === 'eat' || kind === 'equip' || kind === 'repair') {
          checkRef(itemMap, obj.target, `${op}.target`, 'item')
          if (kind === 'eat' && itemMap.get(obj.target).category !== 'food') {
            fail('REFERENCE', 'eat objective must target a food item', `${op}.target`)
          }
          if ((kind === 'equip' || kind === 'repair') && !['tool', 'equipment'].includes(itemMap.get(obj.target).category)) {
            fail('REFERENCE', 'equip/repair objective must target a tool or equipment', `${op}.target`)
          }
        } else if (kind === 'craft' || kind === 'cook') {
          checkRef(recipeMap, obj.target, `${op}.target`, 'recipe')
          if (kind === 'cook' && !['campfire', 'mill'].includes(recipeMap.get(obj.target).station)) {
            fail('REFERENCE', 'cook objective must target a campfire/mill recipe', `${op}.target`)
          }
        } else if (kind === 'build' || kind === 'plant' || kind === 'tend') {
          checkRef(buildingMap, obj.target, `${op}.target`, 'building')
        } else if (kind === 'discover') {
          checkRef(siteMap, obj.target, `${op}.target`, 'site')
        } else if (kind === 'discover_biome') {
          checkRef(biomeMap, obj.target, `${op}.target`, 'biome')
        } else if (kind === 'visit') {
          checkRef(npcMap, obj.target, `${op}.target`, 'npc')
        }
      }
    }
    const reward = q.rewardBundle
    const rp = `${p}.rewardBundle`
    checkKeys(reward, ['items', 'xp', 'unlocks'], [], rp)
    const rewardItems = checkArray(reward.items, `${rp}.items`, 0, 8)
    for (let j = 0; j < rewardItems.length; j++) {
      const item = rewardItems[j]
      const ip = `${rp}.items[${j}]`
      checkKeys(item, ['itemId', 'qty'], [], ip)
      checkId(item.itemId, `${ip}.itemId`)
      checkRef(itemMap, item.itemId, `${ip}.itemId`, 'item')
      checkCost(item.qty, `${ip}.qty`, 64)
    }
    const rewardXp = checkArray(reward.xp, `${rp}.xp`, 0, 8)
    for (let j = 0; j < rewardXp.length; j++) {
      const xp = rewardXp[j]
      const xpP = `${rp}.xp[${j}]`
      checkKeys(xp, ['skillId', 'amount'], [], xpP)
      checkId(xp.skillId, `${xpP}.skillId`)
      checkInt(xp.amount, `${xpP}.amount`, 1, 100)
    }
    const unlocks = checkArray(reward.unlocks, `${rp}.unlocks`, 0, 8)
    for (let j = 0; j < unlocks.length; j++) {
      const unlock = unlocks[j]
      const up = `${rp}.unlocks[${j}]`
      checkKeys(unlock, ['kind', 'id'], [], up)
      checkEnum(unlock.kind, `${up}.kind`, UNLOCK_KINDS)
      checkId(unlock.id, `${up}.id`)
    }
    if (rewardItems.length + rewardXp.length + unlocks.length === 0) {
      fail('ZERO_COST', 'quest rewardBundle must not be empty', rp)
    }
    checkEnum(q.scope, `${p}.scope`, QUEST_SCOPES)
    const repeat = checkEnum(q.repeatPolicy, `${p}.repeatPolicy`, REPEAT_POLICIES)
    if (q.sourceNpcOrBoard !== null) {
      checkString(q.sourceNpcOrBoard, `${p}.sourceNpcOrBoard`, 1, 48)
      if (q.sourceNpcOrBoard !== 'board') {
        checkRef(npcMap, q.sourceNpcOrBoard, `${p}.sourceNpcOrBoard`, 'npc')
      }
    }
    if (repeat === 'repeatable') {
      if (q.sourceNpcOrBoard === null) {
        fail('SCHEMA', 'repeatable quests require a source NPC or board', `${p}.sourceNpcOrBoard`)
      }
      if (!('rewardPoolCap' in q)) {
        fail('SCHEMA', 'repeatable quests require a funded rewardPoolCap', p)
      }
      checkInt(q.rewardPoolCap, `${p}.rewardPoolCap`, 1, 1000)
    } else if ('rewardPoolCap' in q) {
      fail('SCHEMA', 'one-shot quests must not set rewardPoolCap', p)
    }
    quests.set(q.id, q)
  }
  for (const q of quests.values()) {
    for (const prereq of q.prerequisites) {
      checkRef(quests, prereq, `quests[${q.id}].prerequisites`, 'quest')
    }
  }
  // Kahn topological check for prerequisite cycles.
  const indegree = new Map()
  const dependents = new Map()
  for (const q of quests.values()) {
    indegree.set(q.id, q.prerequisites.length)
    for (const prereq of q.prerequisites) {
      if (!dependents.has(prereq)) dependents.set(prereq, [])
      dependents.get(prereq).push(q.id)
    }
  }
  const queue = []
  for (const [id, deg] of indegree) if (deg === 0) queue.push(id)
  let visited = 0
  while (queue.length > 0) {
    const id = queue.shift()
    visited++
    for (const next of dependents.get(id) ?? []) {
      const deg = indegree.get(next) - 1
      indegree.set(next, deg)
      if (deg === 0) queue.push(next)
    }
  }
  if (visited !== quests.size) fail('QUEST_CYCLE', 'quest prerequisite cycle detected', 'quests')
  return quests
}

export function computeReachability(raw) {
  const items = new Map(raw.files['items.json'].items.map((item) => [item.id, item]))
  const recipes = raw.files['recipes.json'].recipes
  const buildings = raw.files['buildings.json'].buildings
  const resources = raw.files['biomes.json'].resources
  const wildlife = raw.files['wildlife.json'].wildlife
  const farm = raw.files['survival.json'].tuning.farm
  const obtainable = new Set()
  const built = new Set()
  const stations = new Set()
  const crafted = new Set()

  for (const w of wildlife) {
    for (const drop of w.drops) obtainable.add(drop.itemId)
  }
  const hasTool = (toolType, minTier) => {
    for (const itemId of obtainable) {
      const item = items.get(itemId)
      if (item?.category === 'tool' && item.toolType === toolType && item.toolTier >= minTier) {
        return true
      }
    }
    return false
  }
  let changed = true
  while (changed) {
    changed = false
    for (const r of resources) {
      if (!r.toolType || r.minToolTier === 0 || hasTool(r.toolType, r.minToolTier)) {
        for (const y of r.yields) {
          if (!obtainable.has(y.itemId)) {
            obtainable.add(y.itemId)
            changed = true
          }
        }
      }
    }
    for (const recipe of recipes) {
      if (crafted.has(recipe.id)) continue
      const stationsOk = [recipe.station, ...(recipe.alternateStations ?? [])].some(
        (station) => station === 'hand' || stations.has(station),
      )
      if (!stationsOk) continue
      if (!recipe.inputs.every((input) => obtainable.has(input.itemId))) continue
      if (recipe.toolRequired) {
        if (!hasTool(recipe.toolRequired.toolType, recipe.toolRequired.minTier)) continue
      }
      crafted.add(recipe.id)
      for (const output of recipe.outputs) {
        if (!obtainable.has(output.itemId)) {
          obtainable.add(output.itemId)
          changed = true
        }
      }
    }
    for (const b of buildings) {
      if (built.has(b.id)) continue
      if (!b.requiredMaterials.every((mat) => obtainable.has(mat.itemId))) continue
      if (b.requiresStation && !stations.has(b.requiresStation)) continue
      built.add(b.id)
      for (const tag of b.stationTags) stations.add(tag)
      if (b.category === 'farm') {
        for (const itemId of [farm.harvestItemId, farm.seedItemId]) {
          if (!obtainable.has(itemId)) {
            obtainable.add(itemId)
            changed = true
          }
        }
      }
      changed = true
    }
  }
  return { obtainable, built, stations, crafted }
}

function validateRecipeCycles(recipes) {
  // Build item dependency graph: output item -> input item.
  const items = new Set()
  for (const r of recipes.values()) {
    for (const i of r.inputs) items.add(i.itemId)
    for (const o of r.outputs) items.add(o.itemId)
  }
  const adj = new Map()
  for (const item of items) adj.set(item, new Set())
  for (const r of recipes.values()) {
    for (const o of r.outputs) {
      for (const i of r.inputs) adj.get(o.itemId).add(i.itemId)
    }
  }
  // Tarjan SCC, iterative-ish recursion (small graph, validated alongside memory limits).
  let index = 0
  const stack = []
  const onStack = new Set()
  const indices = new Map()
  const low = new Map()
  const sccs = []
  const strongConnect = (v) => {
    indices.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of adj.get(v)) {
      if (!indices.has(w)) {
        strongConnect(w)
        low.set(v, Math.min(low.get(v), low.get(w)))
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), indices.get(w)))
      }
    }
    if (low.get(v) === indices.get(v)) {
      const component = []
      while (true) {
        const w = stack.pop()
        onStack.delete(w)
        component.push(w)
        if (w === v) break
      }
      sccs.push(component)
    }
  }
  for (const item of items) if (!indices.has(item)) strongConnect(item)

  for (const scc of sccs) {
    if (scc.length < 2) continue
    const member = new Set(scc)
    const cyclicRecipes = []
    for (const r of recipes.values()) {
      const touchesOutput = r.outputs.some((o) => member.has(o.itemId))
      const touchesInput = r.inputs.some((i) => member.has(i.itemId))
      if (touchesOutput && touchesInput) cyclicRecipes.push(r)
    }
    let anyRecyclable = false
    let strictLoss = false
    for (const r of cyclicRecipes) {
      if (r.recyclable === true) anyRecyclable = true
      const inQty = r.inputs.reduce((sum, i) => sum + i.qty, 0)
      const outQty = r.outputs.reduce((sum, o) => sum + o.qty, 0)
      if (outQty > inQty) {
        fail(
          'RECIPE_NET_GAIN',
          `cyclic recipe ${r.id} produces more units than it consumes`,
          `recipes[${r.id}]`,
        )
      }
      if (outQty < inQty) strictLoss = true
    }
    if (!anyRecyclable) {
      fail('RECIPE_CYCLE', `item cycle ${scc.join(',')} needs an explicitly recyclable recipe`, 'recipes')
    }
    if (!strictLoss) {
      fail('RECIPE_NET_GAIN', `cyclic recipe group ${scc.join(',')} must lose materials`, 'recipes')
    }
  }
}

function validateUnlocks(unlocks, maps, p) {
  for (let i = 0; i < unlocks.length; i++) {
    const unlock = unlocks[i]
    const up = `${p}[${i}]`
    if (unlock.kind === 'recipe') checkRef(maps.recipes, unlock.id, `${up}.id`, 'recipe')
    else if (unlock.kind === 'building') checkRef(maps.buildings, unlock.id, `${up}.id`, 'building')
    else if (unlock.kind === 'site_template') checkRef(maps.sites, unlock.id, `${up}.id`, 'site')
    else if (unlock.kind === 'npc') checkRef(maps.npcs, unlock.id, `${up}.id`, 'npc')
  }
}

function crossValidate(raw, maps) {
  const { items, buildings, buildingStations, skills, recipes, survival, biomes, resources, wildlife, encounters, npcs, sites, quests } = maps
  const effortKeys = new Set(EFFORT_COST_KEYS)

  // Recipes: skill, station and tool references.
  for (const r of recipes.values()) {
    checkRef(skills.map, r.skillId, `recipes[${r.id}].skillId`, 'skill')
    const stations = [r.station, ...(r.alternateStations ?? [])]
    for (const station of stations) {
      if (station !== 'hand' && !buildingStations.has(station)) {
        fail('REFERENCE', `unknown crafting station ${station}`, `recipes[${r.id}].station`)
      }
    }
    if (r.skillReq) {
      const skill = checkRef(skills.map, r.skillReq.skillId, `recipes[${r.id}].skillReq.skillId`, 'skill')
      if (r.skillReq.level > skills.maxLevel) {
        fail('BOUNDS', 'skillReq.level exceeds maxLevel', `recipes[${r.id}].skillReq.level`)
      }
      if (skill && r.skillReq.level < 1) {
        fail('BOUNDS', 'skillReq.level must be >= 1', `recipes[${r.id}].skillReq.level`)
      }
    }
    if (r.toolRequired) {
      const hasTool = [...items.values()].some(
        (item) =>
          item.category === 'tool' &&
          item.toolType === r.toolRequired.toolType &&
          item.toolTier >= r.toolRequired.minTier,
      )
      if (!hasTool) {
        fail('REFERENCE', 'toolRequired has no matching tool item', `recipes[${r.id}].toolRequired`)
      }
    }
  }

  // Skills: milestone references.
  for (const skill of skills.map.values()) {
    for (const m of skill.milestones) {
      const mp = `skills[${skill.id}].milestones[${m.id}]`
      if (m.kind === 'yield_bonus') {
        checkRef(items, m.target, `${mp}.target`, 'item')
      } else if (m.kind === 'effort_reduction') {
        if (!effortKeys.has(m.target) && m.target !== 'combatMin') {
          fail('REFERENCE', `unknown effort cost ${m.target}`, `${mp}.target`)
        }
      } else {
        validateUnlocks(m.unlocks, maps, `${mp}.unlocks`)
      }
    }
  }

  // Survival building references.
  for (const buildingId of survival.tuning.rest.buildingIds) {
    const b = checkRef(buildings, buildingId, 'survival.tuning.rest.buildingIds', 'building')
    if (!b.restSite) fail('REFERENCE', 'rest building must declare restSite true', `buildings[${buildingId}]`)
  }
  const farmBuilding = checkRef(buildings, survival.tuning.farm.buildingId, 'survival.tuning.farm.buildingId', 'building')
  if (farmBuilding.category !== 'farm') {
    fail('REFERENCE', 'farm building must have category farm', `buildings[${farmBuilding.id}]`)
  }

  // Resource, wildlife, biome and skill references.
  for (const r of resources.values()) {
    checkRef(skills.map, r.skillId, `biomes.resources[${r.id}].skillId`, 'skill')
  }
  for (const w of wildlife.values()) {
    checkRef(skills.map, w.skillId, `wildlife[${w.id}].skillId`, 'skill')
    for (const biomeId of w.biomes) {
      checkRef(biomes, biomeId, `wildlife[${w.id}].biomes`, 'biome')
    }
  }
  for (const e of encounters.values()) {
    checkRef(skills.map, e.skillId, `encounterTemplate[${e.id}].skillId`, 'skill')
  }

  // Quest XP and unlocks.
  for (const q of quests.values()) {
    for (const xp of q.rewardBundle.xp) {
      checkRef(skills.map, xp.skillId, `quests[${q.id}].rewardBundle.xp`, 'skill')
      if (xp.amount > 1000000) fail('BOUNDS', 'quest xp amount too large', `quests[${q.id}].rewardBundle.xp`)
    }
    validateUnlocks(q.rewardBundle.unlocks, maps, `quests[${q.id}].rewardBundle.unlocks`)
  }

  // Recipe cycle / net-gain check.
  validateRecipeCycles(recipes)

  // Production reachability check (ignores skill level gating/effort pacing).
  const reach = computeReachability(raw)
  for (const recipe of recipes.values()) {
    if (!reach.crafted.has(recipe.id)) {
      fail('UNREACHABLE', `recipe ${recipe.id} is not reachable from raw resources`, `recipes[${recipe.id}]`)
    }
  }
  for (const b of buildings.values()) {
    if (!reach.built.has(b.id)) {
      fail('UNREACHABLE', `building ${b.id} is not reachable from raw resources`, `buildings[${b.id}]`)
    }
  }
  for (const item of items.values()) {
    if (!reach.obtainable.has(item.id)) {
      fail('UNREACHABLE', `item ${item.id} is not obtainable from resources/recipes/wildlife`, `items[${item.id}]`)
    }
  }
}

export function validateRegistry(raw, { checkDigest = true } = {}) {
  const contentVersion = validateManifest(raw)
  const items = parseItems(raw)
  const skills = parseSkills(raw)
  const buildingsParsed = parseBuildings(raw, items)
  const recipes = parseRecipes(raw, items)
  const survival = parseSurvival(raw, items)
  const biomes = parseBiomes(raw, items)
  const wildlifeParsed = parseWildlife(raw, items)
  const npcs = parseNpcs(raw, items)
  const sites = parseSites(raw, biomes.biomes, biomes.resources, npcs, wildlifeParsed.encounters)
  const quests = parseQuests(raw, items, recipes, buildingsParsed.map, sites, biomes.biomes, npcs)
  const maps = {
    items,
    buildings: buildingsParsed.map,
    buildingStations: buildingsParsed.stationMap,
    skills,
    recipes,
    survival,
    biomes: biomes.biomes,
    resources: biomes.resources,
    wildlife: wildlifeParsed.wildlife,
    encounters: wildlifeParsed.encounters,
    npcs,
    sites,
    quests,
  }
  crossValidate(raw, maps)
  const digest = computeDigest(raw)
  if (checkDigest) {
    const pinned = raw.manifest.pinnedDigest
    if (!/^[0-9a-f]{64}$/.test(pinned)) {
      fail('DIGEST_MISMATCH', 'manifest.pinnedDigest must be a pinned sha256 digest', 'manifest.pinnedDigest')
    }
    if (pinned !== digest) {
      fail('DIGEST_MISMATCH', `pinned digest ${pinned} does not match computed ${digest}`, 'manifest.pinnedDigest')
    }
  }
  const reach = computeReachability(raw)
  return {
    ok: true,
    contentVersion,
    registryVersion: raw.manifest.registryVersion,
    digest,
    counts: {
      items: items.size,
      recipes: recipes.size,
      buildings: buildingsParsed.map.size,
      foods: survival.foods.size,
      skills: skills.map.size,
      quests: quests.size,
      biomes: biomes.biomes.size,
      resources: biomes.resources.size,
      wildlife: wildlifeParsed.wildlife.size,
      encounters: wildlifeParsed.encounters.size,
      npcs: npcs.size,
      sites: sites.size,
    },
    reachable: {
      items: reach.obtainable.size,
      buildings: reach.built.size,
      stations: reach.stations.size,
      recipes: reach.crafted.size,
    },
  }
}

export function validateDir(dir = path.resolve('content/gameplay-v1'), options = {}) {
  const raw = loadRegistry(dir)
  const result = validateRegistry(raw, options)
  return { ...result, dir: path.relative(process.cwd(), dir) || '.' }
}

function isMain() {
  if (!process.argv[1]) return false
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
}

if (isMain()) {
  const target = process.argv[2] ?? path.resolve('content/gameplay-v1')
  try {
    const result = validateDir(target)
    console.log(JSON.stringify(result, null, 2))
  } catch (err) {
    if (err instanceof ContentError) {
      console.error(`CONTENT VALIDATION FAILED [${err.code}]: ${err.message}`)
    } else {
      console.error(`CONTENT VALIDATION FAILED: ${err.message}`)
    }
    process.exit(1)
  }
}
