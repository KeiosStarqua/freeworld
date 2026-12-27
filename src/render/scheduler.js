// Time-sliced generator scheduler and per-frame allocation budget.
export class SliceScheduler {
  constructor({ maxSliceMs = 4, clock = () => performance.now(), maxSteps = 10000 } = {}) {
    this.maxSliceMs = maxSliceMs
    this.clock = clock
    this.maxSteps = maxSteps
    this.queue = []
    this.current = null
    this.seq = 0
    this.runs = 0
    this.steps = 0
  }
  get busy() {
    return !!this.current || this.queue.length > 0
  }
  schedule(work, { priority = 0, id = null, onDone = null } = {}) {
    const task = {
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
  cancel(task) {
    if (!task || task.cancelled) return
    task.cancelled = true
    if (task.iter?.return) {
      try {
        task.iter.return()
      } catch {}
    }
    if (this.current === task) this.current = null
    const i = this.queue.indexOf(task)
    if (i !== -1) this.queue.splice(i, 1)
  }
  clear() {
    if (this.current) this.cancel(this.current)
    for (const task of this.queue.splice(0)) this.cancel(task)
    this.current = null
  }
  run({ shouldStop = null } = {}) {
    const start = this.clock()
    this.runs++
    let stepsThisRun = 0
    while (this.current || this.queue.length) {
      if (!this.current) {
        const task = this.queue.shift()
        if (!task || task.cancelled) continue
        let iter = task.work
        if (typeof iter === 'function') iter = iter()
        if (!iter || typeof iter.next !== 'function') {
          task.onDone?.(undefined)
          continue
        }
        task.iter = iter
        this.current = task
      }
      if (this.current.cancelled) {
        this.current = null
        continue
      }
      const task = this.current
      const step = task.iter.next()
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
  constructor({ maxUnits = 4096 } = {}) {
    this.maxUnits = maxUnits
    this.used = 0
    this.rejected = 0
  }
  reset() {
    this.used = 0
  }
  charge(units = 1) {
    if (!Number.isFinite(units) || units <= 0) return true
    if (this.used + units > this.maxUnits) {
      this.rejected += units
      return false
    }
    this.used += units
    return true
  }
  get remaining() {
    return Math.max(0, this.maxUnits - this.used)
  }
  get exhausted() {
    return this.used >= this.maxUnits
  }
}
