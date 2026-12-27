#!/usr/bin/env node
// P11 content validation CLI. Usage:
//   node tests/progression/validate.mjs [path-to-registry.json]
// Prints a deterministic JSON summary; exits non-zero on invalid content.
import fs from 'node:fs'
import path from 'node:path'
import { validateContent, validateBalance, ProgressionError } from './progression.mjs'

const file = process.argv[2] ?? path.resolve('content/seasons/registry.json')
let text
try {
  text = fs.readFileSync(file, 'utf8')
} catch (err) {
  console.error(`VALIDATION FAILED: cannot read ${file}: ${err.message}`)
  process.exit(2)
}
try {
  const registry = validateContent(text)
  const balance = validateBalance(registry)
  if (!balance.allPathsMeetThresholds) {
    console.error('VALIDATION FAILED: balance simulation does not meet thresholds')
    process.exit(1)
  }
  const objectives = registry.season.objectives
  const totalRules = registry.xp_rules.reduce((sum, r) => sum + r.amount, 0)
  const summary = {
    ok: true,
    file,
    bytes: Buffer.byteLength(text, 'utf8'),
    schema: registry.schema,
    contentVersion: registry.content_version,
    xpRules: registry.xp_rules.length,
    unlocks: registry.unlocks.length,
    landmarks: registry.landmarks.length,
    expeditions: registry.expeditions.length,
    seasonObjectives: objectives.length,
    objectivesRequired: registry.season.objectives_required,
    projects: registry.projects.length,
    projectStages: registry.projects.reduce((sum, p) => sum + p.stages.length, 0),
    quests: registry.quests.length,
    coopQuests: registry.quests.filter((q) => q.kind === 'coop').length,
    endingQuests: registry.quests.filter((q) => q.ending).length,
    peacefulQuests: registry.quests.filter((q) => q.kind === 'peaceful').length,
    firstSessionSteps: registry.quests.find((q) => q.kind === 'first_session').steps.length,
    rewards: registry.rewards.length,
    sumOfRuleAmounts: totalRules,
    balanceAllPathsMeetThresholds: balance.allPathsMeetThresholds,
    balanceSeasonsToLevel10: Object.fromEntries(
      balance.paths.map((p) => [p.path, p.seasonsToLevel10]),
    ),
  }
  console.log(JSON.stringify(summary, null, 2))
} catch (err) {
  if (err instanceof ProgressionError) {
    console.error(`VALIDATION FAILED [${err.code}]: ${err.detail || err.message}`)
  } else {
    console.error(`VALIDATION FAILED: ${err.message}`)
  }
  process.exit(1)
}
