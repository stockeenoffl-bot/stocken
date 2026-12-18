import type { ChartLevel } from '@/lib/levels'
import type { Bar } from '@/lib/indicators'

// Example data for the public landing page only, always labelled as a sample.

export const SAMPLE_LEVELS: ChartLevel[] = [
  { id: 'bull1', type: 'bull', from: 24100, to: 24150 },
  { id: 'bear1', type: 'bear', from: 24420, to: 24480 },
  { id: 'liq1', type: 'liq', from: 24290, to: 24325 },
]
export const SAMPLE_INVALIDATION = 24060

// Price path: [5-minute candles before the last one, price]
const PATH = [
  [600, 24205], [570, 24235], [513, 24330], [456, 24460], [399, 24385], [342, 24270], [291, 24122], [251, 24142],
  [194, 24292], [142, 24436], [97, 24330], [57, 24212], [28, 24236], [0, 24250.7],
]

/** 15-minute candles over the last eight weekdays. Times are chart times (IST shown as UTC). */
export function sampleCandles(): Bar[] {
  let seed = 7
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const at = (u: number) => {
    let i = 1
    while (PATH[i][0] > u) i++
    const [x0, y0] = PATH[i - 1]
    const [x1, y1] = PATH[i]
    const t = (x0 - u) / (x0 - x1)
    return y0 + (y1 - y0) * t * t * (3 - 2 * t)
  }
  const days: number[] = []
  const d = new Date()
  let day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000
  while (days.length < 8) {
    day -= 86400
    if (new Date(day * 1000).getUTCDay() % 6) days.unshift(day)
  }

  const out: Bar[] = []
  let prev = at(600)
  for (let i = 0; i < 600; i++) {
    const u = 599 - i
    const close = u === 0 ? 24250.7 : at(u) + (rnd() - 0.5) * 17
    const high = Math.max(prev, close) + rnd() * 5
    const low = Math.min(prev, close) - rnd() * 5
    const time = days[Math.floor(i / 75)] + 33300 + Math.floor((i % 75) / 3) * 900
    const last = out[out.length - 1]
    if (last?.time === time) {
      last.high = Math.max(last.high, high)
      last.low = Math.min(last.low, low)
      last.close = close
    } else out.push({ time, open: prev, high, low, close, volume: 0 })
    prev = close
  }
  return out
}
