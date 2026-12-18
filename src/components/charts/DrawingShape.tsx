import { fmtPrice } from '@/lib/candles'
import type { ChartDrawing } from '@/types/chart'

export const FIBS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
export const DEFAULT_COLOR = '#F2D16B'

interface Props {
  d: ChartDrawing
  x1: number
  y1: number
  x2: number
  y2: number
  width: number
  selected?: boolean
}

/** One published drawing, in plot pixels. Never takes pointer events: LiveChart does the hit testing. */
export default function DrawingShape({ d, x1, y1, x2, y2, width, selected }: Props) {
  const color = d.color || DEFAULT_COLOR
  const sw = selected ? 2.6 : 1.8
  const dash = d.lineStyle === 'dashed' ? '6 4' : undefined
  const name = d.label || d.text || ''
  const left = Math.min(x1, x2)
  const right = Math.max(x1, x2)
  const label = (x: number, y: number, t: string, anchor: 'start' | 'middle' = 'start') => (
    <text x={x} y={y} textAnchor={anchor} fill={color} fontSize={11.5} fontWeight={700} stroke="#08070F" strokeWidth={4} paintOrder="stroke">
      {t}
    </text>
  )
  const dots = selected && d.type !== 'hline' && d.type !== 'text' && (
    <>
      <circle cx={x1} cy={y1} r={6} fill="#08070F" stroke={color} strokeWidth={2} />
      <circle cx={x2} cy={y2} r={6} fill="#08070F" stroke={color} strokeWidth={2} />
    </>
  )

  if (d.type === 'hline')
    return (
      <g>
        <line x1={0} x2={width} y1={y1} y2={y1} stroke={color} strokeWidth={sw} strokeDasharray={d.lineStyle === 'solid' ? undefined : '6 4'} />
        {label(10, y1 - 6, name ? `${name}  ${fmtPrice(d.price1)}` : fmtPrice(d.price1))}
      </g>
    )
  if (d.type === 'text')
    return (
      <g>
        {selected && <circle cx={x1 - 7} cy={y1 - 4} r={3.5} fill={color} />}
        {label(x1, y1, name || 'Text')}
      </g>
    )
  if (d.type === 'zone')
    return (
      <g>
        <rect
          x={left}
          y={Math.min(y1, y2)}
          width={Math.max(2, right - left)}
          height={Math.max(2, Math.abs(y2 - y1))}
          fill={color}
          fillOpacity={0.14}
          stroke={color}
          strokeWidth={sw}
          strokeDasharray={dash}
        />
        {name && label(left + 7, Math.min(y1, y2) - 6, name)}
        {dots}
      </g>
    )
  if (d.type === 'fib')
    return (
      <g>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeOpacity={0.45} strokeDasharray="4 4" />
        {FIBS.map((f) => {
          const y = y1 + (y2 - y1) * f
          return (
            <g key={f}>
              <line x1={left} x2={Math.max(right, left + 40)} y1={y} y2={y} stroke={color} strokeWidth={f === 0.5 || f === 0.618 ? 1.8 : 1.1} />
              {label(left + 4, y - 4, `${f}  ${fmtPrice(d.price1 + (d.price2 - d.price1) * f)}`)}
            </g>
          )
        })}
        {dots}
      </g>
    )

  const a = Math.atan2(y2 - y1, x2 - x1)
  const wing = (s: number) => `${x2 - 12 * Math.cos(a + s)},${y2 - 12 * Math.sin(a + s)}`
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={sw} strokeDasharray={dash} strokeLinecap="round" />
      {d.type === 'arrow' && <polygon points={`${x2},${y2} ${wing(-0.5)} ${wing(0.5)}`} fill={color} />}
      {name && label((x1 + x2) / 2, (y1 + y2) / 2 - 9, name, 'middle')}
      {dots}
    </g>
  )
}
