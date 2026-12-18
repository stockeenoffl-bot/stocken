// Admin-only chart indicators. Row times are chart times (IST shown as UTC), see toChartTime.

export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

const day = (t: number) => Math.floor(t / 86400)

export function ema(rows: Bar[], period: number) {
  const k = 2 / (period + 1)
  let v = rows[0]?.close ?? 0
  return rows.map((r) => {
    v = r.close * k + v * (1 - k)
    return { time: r.time, value: +v.toFixed(2) }
  })
}

/**
 * Average traded price, restarting every day. Indices trade no volume of their
 * own, so for them every candle counts the same: `weighted` is false and the
 * chart calls the line "Average price" instead of VWAP.
 */
export function vwap(rows: Bar[]) {
  const weighted = rows.some((r) => r.volume > 0)
  let pv = 0
  let vol = 0
  let d = -1
  const line = rows.map((r) => {
    if (day(r.time) !== d) {
      d = day(r.time)
      pv = 0
      vol = 0
    }
    const typical = (r.high + r.low + r.close) / 3
    const w = weighted ? r.volume : 1
    pv += typical * w
    vol += w
    return { time: r.time, value: +(vol ? pv / vol : typical).toFixed(2) }
  })
  return { weighted, line }
}

export interface DayLevels {
  /** Chart time of the first candle of the day, and of the next day's first candle (null = today). */
  start: number
  end: number | null
  p: number
  tc: number
  bc: number
  r: [number, number, number]
  s: [number, number, number]
}

export function pivots(h: number, l: number, c: number): Omit<DayLevels, 'start' | 'end'> {
  const p = (h + l + c) / 3
  const bc = (h + l) / 2
  const tc = 2 * p - bc
  return {
    p,
    tc: Math.max(tc, bc),
    bc: Math.min(tc, bc),
    r: [2 * p - l, p + (h - l), h + 2 * (p - l)],
    s: [2 * p - h, p - (h - l), l - 2 * (h - p)],
  }
}

/** CPR and floor pivots for every day on an intraday chart, each from the day before it. */
export function dayLevels(rows: Bar[], daily: Bar[]): DayLevels[] {
  const days: { d: number; start: number; h: number; l: number; c: number }[] = []
  for (const r of rows) {
    const last = days[days.length - 1]
    if (!last || last.d !== day(r.time)) days.push({ d: day(r.time), start: r.time, h: r.high, l: r.low, c: r.close })
    else {
      last.h = Math.max(last.h, r.high)
      last.l = Math.min(last.l, r.low)
      last.c = r.close
    }
  }
  const out: DayLevels[] = []
  days.forEach((x, i) => {
    // Daily candles are exact; the loaded intraday candles fill in if a day is missing
    const exact = daily.filter((q) => day(q.time) < x.d).pop()
    const prev = i > 0 ? days[i - 1] : null
    const src = exact && (!prev || day(exact.time) >= prev.d) ? { h: exact.high, l: exact.low, c: exact.close } : prev
    if (src) out.push({ ...pivots(src.h, src.l, src.c), start: x.start, end: days[i + 1]?.start ?? null })
  })
  return out
}
