import { useEffect, useState } from 'react'
import AliceBlueMiniChart from '@/components/charts/AliceBlueMiniChart'
import LiveChart from '@/components/charts/LiveChart'
import QuotesBoard from '@/components/charts/QuotesBoard'
import SymbolPicker from '@/components/charts/SymbolPicker'
import PriceNow, { type LiveQuote } from '@/components/PriceNow'
import { useMarket } from '@/contexts/MarketContext'
import { useLiveMarket } from '@/hooks/useLiveMarket'
import { publishedLevels } from '@/lib/levels'

const TILES = ['NIFTY 50', 'SENSEX', 'BANKNIFTY', 'FINNIFTY']
const INDICES = ['NIFTY 50', 'SENSEX', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'INDIA VIX']
const SHARES = [
  'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'TCS', 'INFY', 'SBIN', 'ITC', 'LT', 'AXISBANK', 'KOTAKBANK', 'BHARTIARTL',
  'HINDUNILVR', 'MARUTI', 'BAJFINANCE', 'TATAMOTORS', 'SUNPHARMA', 'WIPRO', 'ADANIENT',
]

/** Live chart for any index or share. NIFTY and SENSEX also show the published levels. */
export default function Markets() {
  const { market, setMarket } = useMarket()
  const [symbol, setSymbol] = useState<string>(market)
  const [quote, setQuote] = useState<LiveQuote | null>(null)
  const { data } = useLiveMarket(symbol)
  const { levels, invalidation } = publishedLevels(data)
  useEffect(() => setQuote(null), [symbol])

  const choose = (s: string) => {
    setSymbol(s)
    if (s === 'NIFTY 50' || s === 'SENSEX') setMarket(s)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <h1 className="sr-only">Markets</h1>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3.5 py-3 lg:px-5 lg:pt-3.5">
        <SymbolPicker value={symbol} onChange={choose} />
        <PriceNow quote={quote} />
      </div>
      <div className="lg:px-5">
        <LiveChart
          symbol={symbol}
          levels={levels}
          invalidation={invalidation}
          drawings={data.published ? data.drawings : undefined}
          onQuote={(q, dir) => setQuote({ q, dir })}
          className="max-lg:rounded-none max-lg:border-x-0"
        />
      </div>
      <div className="ze-noscroll mt-3.5 grid auto-cols-[minmax(168px,1fr)] grid-flow-col gap-3 overflow-x-auto px-3.5 lg:px-5">
        {TILES.map((s) => (
          <AliceBlueMiniChart key={s} symbol={s} onSelect={choose} selected={symbol === s} />
        ))}
      </div>
      <div className="mt-3.5 grid items-start gap-3.5 px-3.5 lg:grid-cols-2 lg:px-5">
        <QuotesBoard title="Indices" symbols={INDICES} selected={symbol} onSelect={choose} />
        <QuotesBoard title="Large shares" symbols={SHARES} selected={symbol} onSelect={choose} />
      </div>
    </div>
  )
}
