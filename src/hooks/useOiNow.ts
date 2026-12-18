import { useEffect, useState } from 'react'
import { aliceBlueService, type OiChangeRow, type OiMarket } from '@/services/aliceBlueService'
import { isMarketOpenIST } from '@/lib/candles'

/** Newest open-interest reading for the near expiry, refreshed every minute while the market is open. */
export function useOiNow(market: string): OiChangeRow | null {
  const [row, setRow] = useState<OiChangeRow | null>(null)
  useEffect(() => {
    let alive = true
    const key: OiMarket = market === 'SENSEX' ? 'SENSEX' : 'NIFTY50'
    const load = async () => {
      try {
        const meta = await aliceBlueService.getOiMeta(key)
        if (!meta.expiry) return
        const r = await aliceBlueService.getOiChange({
          market: key,
          date: meta.day,
          expiry: meta.expiry,
          interval: 5,
          baseline: 'prev',
          positional: false,
          strikes: meta.defaultStrikes,
        })
        if (alive) setRow(r.rows[r.rows.length - 1] || null)
      } catch {
        /* the card simply stays away until there is real data */
      }
    }
    setRow(null)
    void load()
    const id = setInterval(() => {
      if (!document.hidden && isMarketOpenIST()) void load()
    }, 60000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [market])
  return row
}

/** 12,34,567 contracts as "12.3 L", with a sign when asked for. */
export function lakh(v: number, sign = true): string {
  const a = Math.abs(v)
  const t = a >= 1e7 ? `${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${(a / 1e5).toFixed(1)} L` : a >= 1000 ? `${(a / 1000).toFixed(1)} K` : String(Math.round(a))
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + t
}

/** What the reading means, in one plain sentence. */
export function oiReading(r: Pick<OiChangeRow, 'call' | 'put' | 'diff'>) {
  const gap = lakh(r.diff, false).replace('−', '')
  return r.diff >= 0
    ? { head: 'Put side is stronger', cls: 'c-bull', text: `Puts are ${gap} ahead of calls in open interest added. Put sellers usually expect support below.` }
    : { head: 'Call side is stronger', cls: 'c-bear', text: `Calls are ${gap} ahead of puts in open interest added. Call sellers usually expect resistance above.` }
}
