import { useEffect, useMemo, useState } from 'react'
import { marketDataService } from '@/services/marketDataService'
import { useLiveQuotes } from '@/hooks/useLiveQuotes'
import { fmtPrice } from '@/lib/candles'

interface Props {
  symbol: string // gateway symbol e.g. 'NIFTY 50', 'SENSEX'
  onSelect: (symbol: string) => void
  selected?: boolean
}

/** Live index tile with the day's line. */
export default function AliceBlueMiniChart({ symbol, onSelect, selected }: Props) {
  const symbols = useMemo(() => [symbol], [symbol])
  const { quotes, dirs } = useLiveQuotes(symbols)
  const quote = quotes[symbol]
  const [series, setSeries] = useState<number[]>([])

  useEffect(() => {
    let alive = true
    const load = () =>
      marketDataService
        .getCandles(symbol, '5m', '1D')
        .then((c) => alive && setSeries(c.map((x) => x.close)))
        .catch(() => undefined)
    void load()
    const id = setInterval(load, 60000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [symbol])

  const data = quote && series.length ? [...series.slice(0, -1), quote.ltp] : series
  const min = Math.min(...data)
  const span = Math.max(...data) - min || 1
  const points = data.length > 1 ? data.map((v, i) => `${((i / (data.length - 1)) * 100).toFixed(2)},${(44 - ((v - min) / span) * 40).toFixed(2)}`).join(' ') : ''
  const up = (quote?.change ?? 0) >= 0
  const color = up ? '#2BD9A8' : '#FF6680'
  const dir = dirs[symbol]

  return (
    <button type="button" aria-pressed={selected} onClick={() => onSelect(symbol)} className={`ze-card min-w-[168px] overflow-hidden pt-3 text-left ${selected ? '!border-[#7C5CFF]' : ''}`}>
      <span className="flex items-center justify-between px-4 text-[13px] font-semibold text-[#A9A4C4]">
        {symbol}
        {quote && (
          <span className={up ? 'c-bull' : 'c-bear'}>
            {up ? '▲' : '▼'} {Math.abs(quote.changePercent).toFixed(2)}%
          </span>
        )}
      </span>
      <strong key={quote?.ltp} className={`block px-4 text-lg font-extrabold ${dir === 'up' ? 'ze-tickup' : dir === 'down' ? 'ze-tickdn' : ''}`}>
        {quote ? fmtPrice(quote.ltp) : '–'}
      </strong>
      <svg className="mt-1 block h-12 w-full" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">
        {points && (
          <g className="ze-wipe0">
            <polygon points={`0,48 ${points} 100,48`} fill={color} opacity={0.1} />
            <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </g>
        )}
      </svg>
    </button>
  )
}
