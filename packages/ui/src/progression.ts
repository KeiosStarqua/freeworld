// P11 progression/seasons/community UI projection. Pure display projection of
// the frozen content registry and accepted history; durable XP, season
// transitions and contribution ledgers remain Rust/P00 authority.
import seasons from '../../../content/seasons/registry.json' with { type: 'json' }

import type { HistoryEntry } from './corrections.ts'

export const PROGRESSION_CONTENT = seasons

export interface QuestTarget {
  kind: string
  ref?: string
  count: number
  progress_reducer?: string
}
export interface QuestStep {
  id: string
  target: QuestTarget
  progress_reducer?: string
}
export interface QuestDef {
  id: string
  kind?: string
  optional?: boolean
  ending?: boolean
  recovery?: unknown
  reward_id?: string
  localized?: unknown
  start?: { kind: string; quest?: string; quests?: string[] }
  target: QuestTarget
  steps?: QuestStep[]
}
export interface ProjectStageDef {
  id: string
  targets: { asset: string; amount: number }[]
}
export interface ProjectDef {
  id: string
  quest_id?: string
  title_key?: string
  summary_key?: string
  title?: string
  summary?: string
  stages: ProjectStageDef[]
}
export interface SeasonObjectiveDef {
  id: string
  event: string
  [key: string]: unknown
}
/** Shape of content/seasons/registry.json that the projections read. */
export interface ProgressionRegistry {
  quests?: QuestDef[]
  unlocks?: { level: number; [key: string]: unknown }[]
  projects?: ProjectDef[]
  season?: { id?: string; objectives?: SeasonObjectiveDef[]; objectives_required?: number }
  content_version?: unknown
}

export type EventCounts = Map<string, number>
export interface EventScan {
  events: EventCounts
  distinct: Map<string, boolean>
  crops: number
}
export type QuestStatus = 'complete' | 'active' | 'available' | 'locked'
export interface QuestStepResult {
  id: string
  target: QuestTarget
  progress: number
  count: number
  done: boolean
}
export interface QuestResult {
  id: string
  kind: string | undefined
  optional: boolean | undefined
  ending: boolean | undefined
  recovery: unknown
  rewardId: string | undefined
  localizedKey: unknown
  status: QuestStatus
  steps: QuestStepResult[]
  complete: boolean
}
export interface QuestEvaluation extends EventScan {
  quests: QuestResult[]
}
export interface SeasonState {
  seasonId?: string
  contributions?: Record<string, unknown>
  projects?: Record<
    string,
    {
      contributions?: Record<string, unknown>
      stages?: Record<string, { contributions?: Record<string, Record<string, number> | undefined> }>
    }
  >
}
export const MAX_LEVEL = 10
export const MAX_XP = 2250
export const XP_PER_LEVEL_FORMULA = (level: number): number => 25 * level * (level - 1)

export function totalXpForLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL)
    throw Error('BAD_LEVEL')
  return XP_PER_LEVEL_FORMULA(level)
}

export function levelForXp(xp: unknown): number {
  const clamped = Math.max(0, Math.min(MAX_XP, Math.floor(Number(xp) || 0)))
  let level = 1
  for (let l = 2; l <= MAX_LEVEL; l++) {
    if (clamped >= XP_PER_LEVEL_FORMULA(l)) level = l
    else break
  }
  return level
}

export function levelProgress(xp: unknown) {
  const level = levelForXp(xp)
  const current = totalXpForLevel(level)
  const next = level < MAX_LEVEL ? totalXpForLevel(level + 1) : MAX_XP
  return {
    level,
    xp: Math.max(0, Math.min(MAX_XP, Math.floor(Number(xp) || 0))),
    currentThreshold: current,
    nextThreshold: next,
    toNext: level < MAX_LEVEL ? Math.max(0, next - (Number(xp) || 0)) : 0,
    max: level >= MAX_LEVEL,
  }
}

export function emptyEventCounts(): EventCounts {
  return new Map()
}

function bump(map: EventCounts, key: string, by = 1) {
  map.set(key, (map.get(key) || 0) + by)
}

function addEvent(map: EventCounts, type: string, detail: string, count = 1) {
  bump(map, `${type}:${detail}`, count)
  bump(map, `${type}:*`, count)
}

export function eventsFromHistory(history: readonly HistoryEntry[] = []): EventScan {
  const events = emptyEventCounts()
  const distinct = new Map<string, boolean>()
  let crops = 0
  const addDistinct = (key: string) => distinct.set(key, true)
  for (const entry of history) {
    const [, by, , label] = entry
    void by
    const text = String(label || '')
    if (text.startsWith('gathered')) {
      for (const [, amount, resource] of text.matchAll(/(\d+)\s+([a-z]+)/g)) {
        addEvent(events, 'gather', resource, Number(amount))
      }
    } else if (text.startsWith('crafted')) {
      const m = text.match(/crafted\s+([A-Za-z]+)/)
      const name = m ? m[1].toLowerCase() : 'item'
      addEvent(events, 'craft', name, 1)
    } else if (text.startsWith('built')) {
      const m = text.match(/built\s+([A-Za-z]+)(?:\s+at\s+(-?\d+),\s*(-?\d+))?/)
      const kind = m ? m[1].toLowerCase() : 'structure'
      addEvent(events, 'building_complete', kind, 1)
      addDistinct(`building_complete:${kind}`)
    } else if (text.startsWith('harvested')) {
      crops += 1
      addEvent(events, 'crop_cycle', 'harvest', 1)
    } else if (text.startsWith('published the')) {
      addEvent(events, 'craft', 'design', 1)
    } else if (text.startsWith('entered')) {
      addEvent(events, 'expedition_complete', 'travel', 1)
    } else if (text.startsWith('placed') || text.startsWith('built custom')) {
      addEvent(events, 'building_complete', 'design', 1)
    }
  }
  return { events, distinct, crops }
}

function targetMet(target: QuestTarget, events: EventCounts, distinct: Map<string, boolean>): number {
  const [type, detail] = String(target.ref || '').split(':')
  if (target.kind === 'event' || target.kind === 'count' || target.kind === 'distinct') {
    if (target.progress_reducer === 'distinct') {
      const prefix = `${type}:`
      let count = 0
      for (const key of distinct.keys())
        if (key.startsWith(prefix) && (detail === '*' || key === target.ref)) count += 1
      return Math.min(count, target.count)
    }
    const full = target.ref as string
    const wildcard = `${type}:*`
    const count = detail === '*' ? events.get(wildcard) || 0 : events.get(full) || 0
    return Math.min(count, target.count)
  }
  return 0
}

export function evaluateQuests(
  registry: ProgressionRegistry,
  history: readonly HistoryEntry[] = [],
  extraEvents: Record<string, number> = {},
): QuestEvaluation {
  const { events, distinct, crops } = eventsFromHistory(history)
  for (const [key, value] of Object.entries(extraEvents)) {
    const [type, detail = '*'] = key.split(':')
    addEvent(events, type, detail, value)
  }
  const completed = new Set<string>()
  const results: QuestResult[] = []
  const ordered = registry.quests || []
  for (let pass = 0; pass < 3; pass++) {
    for (const quest of ordered) {
      if (completed.has(quest.id)) continue
      let started = false
      if (quest.start?.kind === 'always') started = true
      else if (quest.start?.kind === 'quest_complete')
        started = completed.has(quest.start.quest as string)
      else if (quest.start?.kind === 'any_quest')
        started = (quest.start.quests || []).some((q) => completed.has(q))
      else if (quest.start?.kind === 'story')
        started = (events.get('story_grant:*') || 0) > 0
      if (!started) continue
      if (targetMet(quest.target, events, distinct) >= quest.target.count) {
        completed.add(quest.id)
        addEvent(events, 'quest_complete', quest.id, 1)
      }
    }
  }
  for (const quest of ordered) {
    let started = false
    if (quest.start?.kind === 'always') started = true
    else if (quest.start?.kind === 'quest_complete')
      started = completed.has(quest.start.quest as string)
    else if (quest.start?.kind === 'any_quest')
      started = (quest.start.quests || []).some((q) => completed.has(q))
    else if (quest.start?.kind === 'story')
      started = (events.get('story_grant:*') || 0) > 0
    const steps = (quest.steps || []).map((step) => {
      const doneCount = targetMet(
        { ...step.target, progress_reducer: step.progress_reducer },
        events,
        distinct,
      )
      return {
        id: step.id,
        target: step.target,
        progress: doneCount,
        count: step.target.count,
        done: doneCount >= step.target.count,
      }
    })
    const complete = completed.has(quest.id)
    const anyProgress = steps.some((s) => s.progress > 0)
    results.push({
      id: quest.id,
      kind: quest.kind,
      optional: quest.optional,
      ending: quest.ending,
      recovery: quest.recovery,
      rewardId: quest.reward_id,
      localizedKey: quest.localized,
      status: complete
        ? 'complete'
        : started
          ? anyProgress
            ? 'active'
            : 'available'
          : 'locked',
      steps,
      complete,
    })
  }
  return { quests: results, events, distinct, crops }
}

export function xpPreview(questEvaluation: QuestEvaluation, registry: ProgressionRegistry) {
  let xp = 0
  const types = new Set<string>()
  for (const key of questEvaluation.distinct.keys()) {
    const [type, detail] = key.split(':')
    if (type === 'building_complete' && detail) types.add(detail)
  }
  xp += types.size * 15
  const crops = Math.min(questEvaluation.crops * 5, 40)
  xp += crops
  const completedQuests = questEvaluation.quests.filter((q) => q.complete).length
  xp += completedQuests * 30
  // Season objectives completed by observed events.
  const objectiveDefs = registry.season?.objectives || []
  const doneObjectives = new Set<string>()
  for (const obj of objectiveDefs) {
    if ((questEvaluation.events.get(`${obj.event}:*`) || 0) > 0) doneObjectives.add(obj.id)
  }
  xp += doneObjectives.size * 25
  return {
    xp: Math.min(MAX_XP, xp),
    breakdown: {
      gather: questEvaluation.events.get('gather:*') || 0,
      craft: questEvaluation.events.get('craft:*') || 0,
      buildingTypes: types.size,
      crops,
      quests: completedQuests,
      objectives: doneObjectives.size,
    },
    doneObjectives: [...doneObjectives],
  }
}

export function projectProgression({
  history = [],
  registry = seasons,
  extraEvents = {},
  seasonState = null,
}: {
  history?: readonly HistoryEntry[]
  registry?: ProgressionRegistry
  extraEvents?: Record<string, number>
  seasonState?: SeasonState | null
} = {}) {
  const evaluation = evaluateQuests(registry, history, extraEvents)
  const xpInfo = xpPreview(evaluation, registry)
  const progress = levelProgress(xpInfo.xp)
  const unlocks = (registry.unlocks || []).map((u) => ({
    ...u,
    unlocked: u.level <= progress.level,
  }))
  const objectives = (registry.season?.objectives || []).map((o) => ({
    ...o,
    done: xpInfo.doneObjectives.includes(o.id),
  }))
  const projects = (registry.projects || []).map((project) => {
    const state = seasonState?.projects?.[project.id] || null
    const stages = project.stages.map((stage) => {
      const contributions = state?.stages?.[stage.id]?.contributions || {}
      const targets = stage.targets.map((target) => {
        const contributed = Object.values(contributions).reduce(
          (sum, byAsset) => sum + (byAsset?.[target.asset] || 0),
          0,
        )
        const complete = contributed >= target.amount
        return {
          asset: target.asset,
          amount: target.amount,
          contributed,
          remaining: Math.max(0, target.amount - contributed),
          complete,
        }
      })
      return {
        id: stage.id,
        targets,
        complete: targets.every((t) => t.complete),
      }
    })
    return {
      id: project.id,
      questId: project.quest_id,
      titleKey: project.title_key,
      summaryKey: project.summary_key,
      title: project.title,
      summary: project.summary,
      stages,
      memorialCount: Object.keys(state?.contributions || {}).length,
    }
  })
  return {
    level: progress,
    xp: xpInfo.xp,
    breakdown: xpInfo.breakdown,
    unlocks,
    objectives,
    objectivesRequired: registry.season?.objectives_required ?? 8,
    objectivesDone: objectives.filter((o) => o.done).length,
    seasonId: seasonState?.seasonId || registry.season?.id || 'season',
    quests: evaluation.quests,
    paths: [
      { id: 'explorer', titleKey: 'progression.pathExplorer', questId: 'q_explorer_path' },
      { id: 'builder', titleKey: 'progression.pathBuilder', questId: 'q_builder_path' },
      { id: 'cultivator', titleKey: 'progression.pathCultivator', questId: 'q_cultivator_path' },
    ],
    projects,
    contentVersion: registry.content_version,
  }
}

export function firstSessionSteps(projection: { quests: QuestResult[] }): QuestStepResult[] {
  const quest = projection.quests.find((q) => q.id === 'q_first_landing')
  return quest ? quest.steps : []
}
