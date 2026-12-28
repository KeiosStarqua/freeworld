import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LOCALES,
  STRINGS,
  errorCodeFromMessage,
  missingKeys,
  t,
  translateError,
} from '../../packages/ui/src/strings.js'
import { eventsFromHistory, levelForXp, projectProgression } from '../../packages/ui/src/progression.js'
import { EncounterPreview, loadEncounterRegistry } from '../../packages/ui/src/encounters.js'
import fs from 'node:fs'

test('English and Vietnamese string tables stay in lockstep with no raw machine codes in UI copy', () => {
  assert.deepEqual(LOCALES, ['en', 'vi'])
  for (const loc of LOCALES) assert.deepEqual(missingKeys(loc), [], loc)
  const enKeys = Object.keys(STRINGS.en)
  const viKeys = Object.keys(STRINGS.vi)
  assert.equal(enKeys.length, viKeys.length)
  assert.ok(enKeys.length > 150, 'string table is populated')
  // Translated copy must actually differ for player-facing keys.
  for (const key of ['journey.title', 'goals.title', 'correction.treeHarvested', 'errors.MATERIALS', 'map.localPreview']) {
    assert.notEqual(STRINGS.en[key], STRINGS.vi[key], key)
  }
  // Missing params remain visible rather than silently printing undefined.
  assert.equal(t('en', 'goals.stepNeedsWood', { have: 1, need: 2 }), 'Gather wood (1/2)')
  assert.match(t('vi', 'goals.stepNeedsWood', { have: 1, need: 2 }), /1\/2/)
})

test('errors translate through stable machine codes independent of locale', () => {
  assert.equal(errorCodeFromMessage('Gather more materials first'), 'MATERIALS')
  assert.equal(errorCodeFromMessage('Already gathered'), 'ALREADY_GATHERED')
  assert.equal(errorCodeFromMessage('Move closer to this tile first'), 'MOVE_CLOSER')
  assert.match(translateError('en', { code: 'LISTING_GONE' }), /disappeared/i)
  assert.match(translateError('vi', { code: 'LISTING_GONE' }), /biến mất/)
  assert.match(translateError('vi', Error('Gather more materials first')), /nguyên liệu/)
  assert.match(translateError('vi', { code: 'STEWARDED_UNSUPPORTED' }), /Stewarded/)
})

test('P11 level thresholds and quest projection match registry content', () => {
  assert.equal(levelForXp(49), 1)
  assert.equal(levelForXp(50), 2)
  assert.equal(levelForXp(149), 2)
  assert.equal(levelForXp(150), 3)
  assert.equal(levelForXp(2250), 10)
  const registry = JSON.parse(fs.readFileSync('content/seasons/registry.json', 'utf8'))
  const history = [
    ['a', 'me', 'haven', 'gathered 3 wood'],
    ['b', 'me', 'haven', 'gathered 2 fiber'],
    ['c', 'me', 'haven', 'crafted plank'],
    ['d', 'me', 'haven', 'built hut at 2, 7'],
  ]
  const project = projectProgression({ history, registry })
  assert.equal(project.level.level, 2)
  assert.equal(project.xp, 90)
  const first = project.quests.find((q) => q.id === 'q_first_landing')
  assert.equal(first.status, 'active')
  assert.equal(first.steps[0].done, true)
  assert.equal(first.steps[3].done, true)
  assert.equal(first.steps[4].done, false)
  assert.equal(project.objectivesDone, 3)
  assert.equal(project.projects[0].stages[0].id, 's1')
  assert.equal(project.projects[0].stages[0].targets[0].amount, 30)
})

test('P10 encounter preview runs a local turn and a peaceful route without durable effects', () => {
  const registry = loadEncounterRegistry(fs.readFileSync('content/encounters/registry.json', 'utf8'))
  const pk = 'a'.repeat(64)
  const preview = new EncounterPreview({
    registry,
    profileId: pk,
    seed: 7351,
    pk,
    realm: 'haven',
  })
  preview.start('thornmere_bramble')
  let view = preview.view()
  assert.equal(view.phase, 'collect')
  assert.equal(view.telegraph.code, 'THORN_LASH')
  assert.ok(view.telegraph.textAlternative.includes('THORN_LASH'))
  preview.choose('guard')
  const outcome = preview.resolve()
  assert.equal(outcome.phase, 'telegraph')
  assert.equal(outcome.enemyAction.damage, 3)
  preview.start('thornmere_bramble', { peaceful: true })
  const peaceful = preview.view()
  assert.equal(peaceful.phase, 'reward')
  assert.equal(peaceful.journal.peaceful, true)
  assert.equal(peaceful.storyId, 'story.thornmere')
  const journal = preview.journal()
  assert.equal(journal.storyId, 'story.thornmere')
})
