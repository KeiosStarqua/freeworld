// Time-sliced generator scheduler and per-frame allocation budget.
export type TaskWork<T = unknown> = Generator<unknown, T, unknown> | (() => Generator<unknown, T, unknown> | null | undefined | void)
export interface ScheduleOptions {
  priority?: number
  id?: string | number | null
  onDone?: ((value: unknown) => void) | null
}
export interface SliceTask {
  work: TaskWork
  priority: number
  id: string | number | null
  onDone: ((value: unknown) => void) | null
  seq: number
  iter: Generator<unknown, unknown, unknown> | null
  cancelled: boolean
}
export interface SliceSchedulerOptions {
  maxSliceMs?: number
  clock?: () => number
  maxSteps?: number
}
export interface SliceRunOptions {
  shouldStop?: (() => boolean) | null
}
export interface SliceRunResult {
  runs: number
  steps: number
  elapsedMs: number
  remaining: number
}

export class SliceScheduler {
  maxSliceMs: number
  clock: () => number
  maxSteps: number
  queue: SliceTask[]
  current: SliceTask | null
  seq: number
  runs: number
  steps: number
  constructor({ maxSliceMs = 4, clock = () => performance.now(), maxSteps = 10000 }: SliceSchedulerOptions = {}) {
    this.maxSliceMs = maxSliceMs
    this.clock = clock
    this.maxSteps = maxSteps
    this.queue = []
    this.current = null
    this.seq = 0
    this.runs = 0
    this.steps = 0
  }
  get busy(): boolean {
    return !!this.current || this.queue.length > 0
  }
  schedule(work: TaskWork, { priority = 0, id = null, onDone = null }: ScheduleOptions = {}): SliceTask {
    const task: SliceTask = {
      work,
      priority,
      id,
      onDone,
      seq: this.seq++,
      iter: null,
      cancelled: false,
    }
    this.queue.push(task)
    this.queue.sort((a, b) => b.priority - a.priority || a.seq - b.seq)
    return task
  }
  cancel(task: SliceTask | null | undefined): void {
    if (!task || task.cancelled) return
    task.cancelled = true
    if (task.iter?.return) {
      try {
        task.iter.return(undefined)
      } catch {}
    }
    if (this.current === task) this.current = null
    const i = this.queue.indexOf(task)
    if (i !== -1) this.queue.splice(i, 1)
  }
  clear(): void {
    if (this.current) this.cancel(this.current)
    for (const task of this.queue.splice(0)) this.cancel(task)
    this.current = null
  }
  run({ shouldStop = null }: SliceRunOptions = {}): SliceRunResult {
    const start = this.clock()
    this.runs++
    let stepsThisRun = 0
    while (this.current || this.queue.length) {
      if (!this.current) {
        const task = this.queue.shift()
        if (!task || task.cancelled) continue
        let iter: unknown = task.work
        if (typeof iter === 'function') iter = (iter as () => unknown)()
        if (!iter || typeof (iter as Generator).next !== 'function') {
          task.onDone?.(undefined)
          continue
        }
        task.iter = iter as Generator<unknown, unknown, unknown>
        this.current = task
      }
      if (this.current.cancelled) {
        this.current = null
        continue
      }
      const task = this.current
      const step = (task.iter as Generator<unknown, unknown, unknown>).next()
      this.steps++
      stepsThisRun++
      if (step.done) {
        this.current = null
        task.onDone?.(step.value)
        continue
      }
      if (
        this.clock() - start >= this.maxSliceMs ||
        stepsThisRun >= this.maxSteps ||
        (shouldStop && shouldStop())
      )
        break
    }
    return {
      runs: this.runs,
      steps: this.steps,
      elapsedMs: this.clock() - start,
      remaining: this.queue.length + (this.current ? 1 : 0),
    }
  }
}

export class FrameBudget {
  maxUnits: number
  used: number
  rejected: number
  constructor({ maxUnits = 4096 }: { maxUnits?: number } = {}) {
    this.maxUnits = maxUnits
    this.used = 0
    this.rejected = 0
  }
  reset(): void {
    this.used = 0
  }
  charge(units = 1): boolean {
    if (!Number.isFinite(units) || units <= 0) return true
    if (this.used + units > this.maxUnits) {
      this.rejected += units
      return false
    }
    this.used += units
    return true
  }
  get remaining(): number {
    return Math.max(0, this.maxUnits - this.used)
  }
  get exhausted(): boolean {
    return this.used >= this.maxUnits
  }
}
