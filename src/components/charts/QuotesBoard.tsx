import { useLiveQuotes } from '@/hooks/useLiveQuotes'
import { fmtPrice } from '@/lib/candles'

interface Props {
  title: string
  symbols: string[]
  onSelect?: (symbol: string) => void
  selected?: string
}

/** Live watchlist. Tap a row to open it on the chart. */
export default function QuotesBoard({ title, symbols, onSelect, selected }: Props) {
  const { quotes, dirs, loaded } = useLiveQuotes(symbols)
  return (
    <section className="ze-card overflow-hidden">
      <h2 className="px-5 pb-2 pt-4 text-base font-bold">{title}</h2>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#2A2542] text-xs text-[#A9A4C4]">
            <th scope="col" className="px-5 py-2 text-left font-semibold">Name</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">Price</th>
            <th scope="col" className="px-2 py-2 pr-5 text-right font-semibold">Change</th>
            <th scope="col" className="hidden px-2 py-2 text-right font-semibold md:table-cell">High</th>
            <th scope="col" className="hidden px-5 py-2 text-right font-semibold md:table-cell">Low</th>
          </tr>
        </thead>
        <tbody>
          {symbols.map((s) => {
            const q = quotes[s]
            const up = (q?.change ?? 0) >= 0
            const dir = dirs[s]
            return (
              <tr key={s} className={`border-b border-[#1A172A] transition-colors last:border-0 hover:bg-[#141122] ${selected === s ? 'bg-[#1D1836]' : ''}`}>
                <td className="px-5">
                  <button type="button" className="min-h-[44px] w-full text-left font-bold" onClick={() => onSelect?.(s)}>
                    {s}
                  </button>
                </td>
                <td className="px-2 text-right font-bold">
                  <span key={q?.ltp} className={dir === 'up' ? 'ze-tickup' : dir === 'down' ? 'ze-tickdn' : ''}>
                    {q ? fmtPrice(q.ltp) : loaded ? '–' : '…'}
                  </span>
                </td>
                <td className={`whitespace-nowrap px-2 pr-5 text-right font-semibold ${up ? 'c-bull' : 'c-bear'}`}>
                  {q && (
                    <>
                      <span className="hidden sm:inline">{up ? '+' : '−'}{fmtPrice(Math.abs(q.change))} </span>
                      {up ? '▲' : '▼'} {Math.abs(q.changePercent).toFixed(2)}%
                    </>
                  )}
                </td>
                <td className="hidden px-2 text-right text-[#A9A4C4] md:table-cell">{q && fmtPrice(q.high)}</td>
                <td className="hidden px-5 text-right text-[#A9A4C4] md:table-cell">{q && fmtPrice(q.low)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}
