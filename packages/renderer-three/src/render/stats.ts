// Frame-time ring buffer with nearest-rank percentiles.
export interface FrameSummary {
  count: number
  p50: number | null
  p95: number | null
  p99: number | null
  avg: number | null
  min: number | null
  max: number | null
  total: number
}

export function nearestRank(samples: readonly number[] | null | undefined, p: number): number | null {
  if (!samples || !samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = Math.min(
    sorted.length,
    Math.max(1, Math.ceil((p / 100) * sorted.length)),
  )
  return sorted[rank - 1] ?? null
}

export class FrameStats {
  capacity: number
  samples: number[]
  cursor: number
  total: number
  constructor(capacity = 240) {
    this.capacity = capacity
    this.samples = []
    this.cursor = 0
    this.total = 0
  }
  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return
    this.total++
    if (this.samples.length < this.capacity) this.samples.push(ms)
    else {
      this.samples[this.cursor] = ms
      this.cursor = (this.cursor + 1) % this.capacity
    }
  }
  get count(): number {
    return this.samples.length
  }
  percentile(p: number): number | null {
    return nearestRank(this.samples, p)
  }
  summary(): FrameSummary {
    if (!this.samples.length)
      return { count: 0, p50: null, p95: null, p99: null, avg: null, min: null, max: null, total: this.total }
    const sorted = [...this.samples].sort((a, b) => a - b)
    const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length
    return {
      count: sorted.length,
      p50: nearestRank(sorted, 50),
      p95: nearestRank(sorted, 95),
      p99: nearestRank(sorted, 99),
      avg,
      min: sorted[0] ?? null,
      max: sorted[sorted.length - 1] ?? null,
      total: this.total,
    }
  }
  clear(): void {
    this.samples.length = 0
    this.cursor = 0
  }
}
