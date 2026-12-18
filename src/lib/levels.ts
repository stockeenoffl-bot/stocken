import type { LiveMarketData } from '@/services/broadcastSyncService'
import { fmtPrice } from '@/lib/candles'

export type LevelType = 'bull' | 'bear' | 'liq'

export interface ChartLevel {
  id: string
  type: LevelType
  from: number
  to: number
}

export const LEVEL: Record<LevelType, { name: string; short: string; color: string; text: string }> = {
  bull: { name: 'Bullish zone', short: 'Bullish', color: '#2BD9A8', text: 'c-bull' },
  bear: { name: 'Bearish zone', short: 'Bearish', color: '#FF7D93', text: 'c-bear' },
  liq: { name: 'Liquidity zone', short: 'Liquidity', color: '#6DB3FF', text: 'c-liq' },
}

/** How many of each kind members can see. */
export const MAX_ZONES: Record<LevelType, number> = { bull: 3, bear: 3, liq: 1 }

export const lo = (z: { from: number; to: number }) => Math.min(z.from, z.to)
export const hi = (z: { from: number; to: number }) => Math.max(z.from, z.to)

/** Whole numbers without decimals, everything else with two. */
export const px = (n: number) => fmtPrice(n, Number.isInteger(n) ? 0 : 2)
export const rangeText = (z: { from: number; to: number }) => `${px(lo(z))} – ${px(hi(z))}`

/** "Bullish zone", or "Bullish zone 2" when there is more than one. */
export function levelName(levels: ChartLevel[], z: ChartLevel, short = false) {
  const same = levels.filter((q) => q.type === z.type)
  const base = short ? LEVEL[z.type].short : LEVEL[z.type].name
  return same.length > 1 ? `${base} ${same.findIndex((q) => q.id === z.id) + 1}` : base
}

/** Zones and invalidation from whatever the admin published (older records included). */
export function publishedLevels(d: LiveMarketData): { levels: ChartLevel[]; invalidation: number | null } {
  if (!d.published) return { levels: [], invalidation: null }
  const pick = (type: LevelType, list: ({ from: number; to: number } | undefined)[]) =>
    list
      .filter((z): z is { from: number; to: number } => Boolean(z && z.from > 0 && z.to > 0))
      .map((z, i) => ({ id: `${type}${i + 1}`, type, from: z.from, to: z.to }))
  const inv = Number(d.invalidationLevel)
  return {
    levels: [
      ...pick('bull', d.bullishZones?.length ? d.bullishZones : [d.bullishZone || d.supportZone, d.bullishZone2, d.bullishZone3]),
      ...pick('bear', d.bearishZones?.length ? d.bearishZones : [d.bearishZone || d.resistanceZone, d.bearishZone2, d.bearishZone3]),
      ...pick('liq', [d.liquidityZone]),
    ],
    invalidation: inv > 0 ? inv : null,
  }
}
