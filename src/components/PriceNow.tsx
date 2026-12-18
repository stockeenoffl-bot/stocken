import { fmtPrice } from '@/lib/candles'
import type { AliceBlueQuote } from '@/services/aliceBlueService'

export interface LiveQuote {
  q: AliceBlueQuote
  dir: 'up' | 'down' | 'flat'
}

/** Live price that flashes green or red when it moves. */
export default function PriceNow({ quote, size = 'lg', change = true }: { quote: LiveQuote | null; size?: 'lg' | 'md'; change?: boolean }) {
  const big = size === 'lg' ? 'text-[26px]' : 'text-lg'
  if (!quote) return <strong className={`${big} font-extrabold text-[#6F6892]`}>–</strong>
  const { q, dir } = quote
  const up = q.change >= 0
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <strong key={q.ltp} className={`${big} whitespace-nowrap font-extrabold leading-tight tracking-[-0.02em] ${dir === 'up' ? 'ze-tickup' : dir === 'down' ? 'ze-tickdn' : ''}`}>
        {fmtPrice(q.ltp)}
      </strong>
      {change && (
        <span className={`whitespace-nowrap text-sm font-bold ${up ? 'c-bull' : 'c-bear'}`}>
          {up ? '+' : '−'}
          {fmtPrice(Math.abs(q.change))} ({Math.abs(q.changePercent).toFixed(2)}%)
        </span>
      )}
    </span>
  )
}
