import { LEVEL, hi, levelName, lo, px, rangeText, type ChartLevel } from '@/lib/levels'
import { fmtPrice } from '@/lib/candles'

interface Props {
  levels: ChartLevel[]
  invalidation: number | null
  price: number | null
  hot: string | null
  onHot: (id: string | null) => void
}

const points = (n: number) => `${Math.round(n).toLocaleString('en-IN')} points`

/** Every level from top to bottom, with the live price sitting where it belongs. */
export default function LevelLadder({ levels, invalidation, price, hot, onHot }: Props) {
  const rows = [
    ...levels.map((z) => ({
      id: z.id,
      at: (z.from + z.to) / 2,
      name: levelName(levels, z),
      cls: LEVEL[z.type].text,
      range: rangeText(z),
      note:
        price === null
          ? ''
          : price >= lo(z) && price <= hi(z)
            ? 'Price is inside this zone'
            : price < lo(z)
              ? `${points(lo(z) - price)} above price`
              : `${points(price - hi(z))} below price`,
    })),
    ...(invalidation
      ? [
          {
            id: 'inv',
            at: invalidation,
            name: 'Invalidation',
            cls: 'c-inv',
            range: px(invalidation),
            note: price === null ? '' : `${points(Math.abs(invalidation - price))} ${invalidation > price ? 'above' : 'below'} price`,
          },
        ]
      : []),
  ].sort((a, b) => b.at - a.at)
  const cut = price === null ? -1 : rows.filter((r) => r.at > price).length

  const now = price !== null && (
    <li key="now" className="ze-sweep my-1 flex items-center justify-between rounded-[9px] bg-[#A996FF] px-3 py-2 font-extrabold text-[#0D0A1C]">
      <span>Price now</span>
      <span>{fmtPrice(price)}</span>
    </li>
  )
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((r, i) => (
        <li key={r.id} className="ze-rise" style={{ animationDelay: `${150 + i * 60}ms` }}>
          {i === cut && now && <ul>{now}</ul>}
          <button
            type="button"
            aria-pressed={hot === r.id}
            onClick={() => onHot(hot === r.id ? null : r.id)}
            className={`grid min-h-[44px] w-full grid-cols-[auto_1fr] gap-x-2.5 rounded-[9px] px-3 py-2 text-left text-sm transition-colors hover:bg-[#161326] ${hot === r.id ? 'bg-[#1D1836]' : ''}`}
          >
            <span className={`font-bold ${r.cls}`}>{r.name}</span>
            <span className="text-right font-bold">{r.range}</span>
            {r.note && <span className="col-span-2 text-xs text-[#8F89AE]">{r.note}</span>}
          </button>
        </li>
      ))}
      {cut === rows.length && now}
    </ul>
  )
}
