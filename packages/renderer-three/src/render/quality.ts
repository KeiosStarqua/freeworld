// Adaptive quality governor: 120-frame rolling window, 2 over-budget windows to
// drop, 5 sub-75% windows to raise, >=5 s between changes, manual override.
export interface QualityLevel {
  readonly name: string
  readonly shadowSize: number
  readonly dprCap: number
  readonly foliage: number
}
export interface QualityChange {
  direction: number
  previous: number
  level: number
  name: string
  config: QualityLevel
  changed: { shadow: number | null; dpr: number | null; foliage: number | null }
  avg?: number | null
  manual?: true
  reason: string
}
export interface QualityGovernorOptions {
  levels?: readonly QualityLevel[]
  budgetMs?: number
  windowSize?: number
  dropWindows?: number
  raiseWindows?: number
  raiseRatio?: number
  minChangeIntervalMs?: number
  initialLevel?: number
}

export const QUALITY_LEVELS: readonly QualityLevel[] = Object.freeze([
  Object.freeze({ name: 'high', shadowSize: 1024, dprCap: 1.6, foliage: 1 }),
  Object.freeze({ name: 'shadow-512', shadowSize: 512, dprCap: 1.6, foliage: 1 }),
  Object.freeze({ name: 'shadow-256', shadowSize: 256, dprCap: 1.6, foliage: 1 }),
  Object.freeze({ name: 'dpr-1.25', shadowSize: 256, dprCap: 1.25, foliage: 1 }),
  Object.freeze({ name: 'dpr-1.0', shadowSize: 256, dprCap: 1.0, foliage: 1 }),
  Object.freeze({ name: 'foliage-low', shadowSize: 256, dprCap: 1.0, foliage: 0.5 }),
])

export class QualityGovernor {
  levels: readonly QualityLevel[]
  budgetMs: number
  windowSize: number
  dropWindows: number
  raiseWindows: number
  raiseRatio: number
  minChangeIntervalMs: number
  level: number
  manualLevel: number | null
  window: number[]
  overStreak: number
  underStreak: number
  lastChangeMs: number
  lastChangeReason: string | null
  windowCount: number
  lastWindowAvg: number | null
  constructor({
    levels = QUALITY_LEVELS,
    budgetMs = 20,
    windowSize = 120,
    dropWindows = 2,
    raiseWindows = 5,
    raiseRatio = 0.75,
    minChangeIntervalMs = 5000,
    initialLevel = 0,
  }: QualityGovernorOptions = {}) {
    this.levels = levels
    this.budgetMs = budgetMs
    this.windowSize = windowSize
    this.dropWindows = dropWindows
    this.raiseWindows = raiseWindows
    this.raiseRatio = raiseRatio
    this.minChangeIntervalMs = minChangeIntervalMs
    this.level = Math.max(0, Math.min(levels.length - 1, initialLevel))
    this.manualLevel = null
    this.window = []
    this.overStreak = 0
    this.underStreak = 0
    this.lastChangeMs = -Infinity
    this.lastChangeReason = null
    this.windowCount = 0
    this.lastWindowAvg = null
  }
  get config(): QualityLevel {
    return this.levels[this.level] as QualityLevel
  }
  get manual(): boolean {
    return this.manualLevel !== null
  }
  record(frameMs: number, nowMs: number): QualityChange | null {
    if (!Number.isFinite(frameMs) || frameMs < 0) return null
    this.window.push(frameMs)
    if (this.window.length < this.windowSize) return null
    const avg = this.window.reduce((a, b) => a + b, 0) / this.window.length
    this.window.length = 0
    this.windowCount++
    this.lastWindowAvg = avg
    if (avg > this.budgetMs) {
      this.overStreak++
      this.underStreak = 0
    } else {
      this.overStreak = 0
      if (avg < this.budgetMs * this.raiseRatio) this.underStreak++
      else this.underStreak = 0
    }
    return this.evaluate(nowMs, avg)
  }
  evaluate(nowMs: number, avg: number | null = null): QualityChange | null {
    if (this.manualLevel !== null) return null
    let direction = 0
    if (this.overStreak >= this.dropWindows && this.level < this.levels.length - 1)
      direction = 1
    else if (this.underStreak >= this.raiseWindows && this.level > 0)
      direction = -1
    if (!direction) return null
    if (nowMs - this.lastChangeMs < this.minChangeIntervalMs) return null
    const previous = this.level
    this.level += direction
    this.lastChangeMs = nowMs
    this.lastChangeReason =
      direction > 0 ? 'over-budget' : 'under-budget'
    this.overStreak = 0
    this.underStreak = 0
    const cfg = this.levels[this.level] as QualityLevel
    const prevCfg = this.levels[previous] as QualityLevel
    return {
      direction,
      previous,
      level: this.level,
      name: cfg.name,
      config: cfg,
      changed: {
        shadow:
          cfg.shadowSize !== prevCfg.shadowSize ? cfg.shadowSize : null,
        dpr: cfg.dprCap !== prevCfg.dprCap ? cfg.dprCap : null,
        foliage: cfg.foliage !== prevCfg.foliage ? cfg.foliage : null,
      },
      avg,
      reason: this.lastChangeReason,
    }
  }
  setManual(level?: number | string | null, nowMs: number | null = null): QualityChange | null {
    if (level === null || level === undefined || level === 'auto') {
      this.manualLevel = null
      this.overStreak = 0
      this.underStreak = 0
      this.window.length = 0
      return null
    }
    let idx: number = level as number
    if (typeof level === 'string')
      idx = this.levels.findIndex((l) => l.name === level)
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.levels.length)
      throw Error('Unknown quality level')
    const previous = this.level
    const prevCfg = this.levels[previous] as QualityLevel
    this.level = idx
    this.manualLevel = idx
    this.window.length = 0
    this.overStreak = 0
    this.underStreak = 0
    if (nowMs !== null) this.lastChangeMs = nowMs
    const cfg = this.levels[idx] as QualityLevel
    return {
      direction: idx > previous ? 1 : idx < previous ? -1 : 0,
      previous,
      level: idx,
      name: cfg.name,
      config: cfg,
      changed: {
        shadow:
          cfg.shadowSize !== prevCfg.shadowSize ? cfg.shadowSize : null,
        dpr: cfg.dprCap !== prevCfg.dprCap ? cfg.dprCap : null,
        foliage: cfg.foliage !== prevCfg.foliage ? cfg.foliage : null,
      },
      manual: true,
      reason: 'manual',
    }
  }
}
