import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { Play } from 'lucide-react'
import { fmtPrice } from '@/lib/candles'
import { LEVEL, hi, lo, px, rangeText } from '@/lib/levels'
import { SAMPLE_INVALIDATION, SAMPLE_LEVELS, sampleCandles } from '@/lib/sampleCandles'

const SECONDS = 9

/** Landing page chart: a made-up day that draws itself, so visitors see how the zones read. */
export default function SampleChart() {
  const boxRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<{ chart: IChartApi; series: ISeriesApi<'Candlestick'> } | null>(null)
  const raf = useRef(0)
  const [bars] = useState(sampleCandles)
  const [shown, setShown] = useState(bars.length)
  const [, redraw] = useState(0)

  const frame = useCallback(() => {
    const c = chartRef.current?.chart
    if (!c) return 0
    const fit = Math.min(bars.length, Math.max(34, Math.floor((boxRef.current?.clientWidth || 600) / 7)))
    c.priceScale('right').applyOptions({ autoScale: true })
    c.timeScale().setVisibleLogicalRange({ from: bars.length - fit, to: bars.length + 3 })
    return bars.length - fit
  }, [bars])

  const play = useCallback(() => {
    const s = chartRef.current?.series
    if (!s) return
    cancelAnimationFrame(raf.current)
    const first = Math.max(1, frame())
    const show = (n: number) => {
      s.setData(bars.slice(0, n).map((b) => ({ ...b, time: b.time as UTCTimestamp })))
      setShown(n)
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return show(bars.length)
    let start = 0
    let at = 0
    const step = (t: number) => {
      if (!start) start = t
      const f = Math.min(1, (t - start) / (SECONDS * 1000))
      const n = Math.max(first + 2, Math.round(first + (bars.length - first) * f))
      if (n !== at) show((at = n))
      if (f < 1) raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }, [bars, frame])

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#A9A4C4',
        fontSize: 11,
        fontFamily: "'Plus Jakarta Sans', 'Segoe UI', sans-serif",
        attributionLogo: false,
      },
      grid: { vertLines: { color: '#17142599' }, horzLines: { color: '#1B182B' } },
      crosshair: {
        vertLine: { color: '#6F6892', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#332D4F' },
        horzLine: { color: '#6F6892', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#332D4F' },
      },
      rightPriceScale: { borderColor: '#1D1930', scaleMargins: { top: 0.06, bottom: 0.05 } },
      timeScale: { borderColor: '#1D1930', timeVisible: true, secondsVisible: false },
      // The wheel and vertical swipes belong to the page here
      handleScroll: { mouseWheel: false, vertTouchDrag: false },
      handleScale: { mouseWheel: false },
      localization: { priceFormatter: (p: number) => fmtPrice(p, 0) },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#2BD9A8',
      downColor: '#FF6680',
      borderVisible: false,
      wickUpColor: '#2BD9A8',
      wickDownColor: '#FF6680',
      priceLineColor: '#A996FF',
      priceLineStyle: LineStyle.Dotted,
      // Keep every zone in view from the first candle
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 24030, maxValue: 24500 } }),
    })
    // Empty points hold the whole time scale still while candles arrive
    chart.addSeries(LineSeries, {}).setData(bars.map((b) => ({ time: b.time as UTCTimestamp })))
    series.setData(bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })))
    chartRef.current = { chart, series }

    let watch = 0
    let sig = ''
    const loop = () => {
      watch = requestAnimationFrame(loop)
      const next = [series.priceToCoordinate(24100), series.priceToCoordinate(24480), chart.timeScale().width()].join()
      if (next !== sig) {
        sig = next
        redraw((n) => n + 1)
      }
    }
    watch = requestAnimationFrame(loop)
    const begin = requestAnimationFrame(play)
    return () => {
      cancelAnimationFrame(watch)
      cancelAnimationFrame(begin)
      cancelAnimationFrame(raf.current)
      chartRef.current = null
      chart.remove()
    }
  }, [bars, play])

  const last = bars[shown - 1]
  const change = last.close - bars[Math.max(0, bars.length - 26)].close
  const width = chartRef.current?.chart.timeScale().width() || 0
  const y = (p: number) => Number(chartRef.current?.series.priceToCoordinate(p) ?? -99)
  const inside = SAMPLE_LEVELS.find((z) => last.close >= lo(z) - 4 && last.close <= hi(z) + 4)
  const done = shown >= bars.length
  const wide = width > 440

  return (
    <section className="lp-glass lp-float" aria-label="Sample chart">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2.5 pt-3.5">
        <span className="flex items-baseline gap-2">
          <strong>NIFTY 50</strong>
          <strong className="text-xl font-extrabold">{fmtPrice(last.close)}</strong>
          <span className={`hidden text-[13px] font-bold sm:inline ${change >= 0 ? 'c-bull' : 'c-bear'}`}>
            {change >= 0 ? '+' : '−'}
            {fmtPrice(Math.abs(change))}
          </span>
        </span>
        <span className="ze-tag t-bull">
          <span className="ze-dot" />
          Bullish above 24,220
        </span>
      </div>
      <div className="relative h-[320px] lg:h-[410px]">
        <div ref={boxRef} className="absolute inset-0" />
        <svg className="pointer-events-none absolute left-0 top-0 z-[3] h-full" width={width} aria-hidden="true">
          {SAMPLE_LEVELS.map((z) => {
            const top = y(hi(z))
            const on = !done && inside?.id === z.id
            return (
              <g key={z.id}>
                <rect
                  x={-2}
                  width={width + 4}
                  y={top}
                  height={Math.max(2, y(lo(z)) - top)}
                  fill={LEVEL[z.type].color}
                  stroke={LEVEL[z.type].color}
                  strokeOpacity={on ? 0.95 : 0.5}
                  fillOpacity={on ? 0.3 : 0.13}
                  className="transition-[fill-opacity] duration-300"
                />
                <text x={9} y={top + 15} fill={LEVEL[z.type].color} fontSize={11.5} fontWeight={700} stroke="#08070F" strokeWidth={4} paintOrder="stroke">
                  {LEVEL[z.type].name}
                  {wide ? `  ${rangeText(z)}` : ''}
                </text>
              </g>
            )
          })}
          <line x1={0} x2={width} y1={y(SAMPLE_INVALIDATION)} y2={y(SAMPLE_INVALIDATION)} stroke="#FFAE52" strokeWidth={1.6} strokeDasharray="6 4" />
          <text x={9} y={y(SAMPLE_INVALIDATION) - 5} fill="#FFAE52" fontSize={11.5} fontWeight={700} stroke="#08070F" strokeWidth={4} paintOrder="stroke">
            Invalidation{wide ? `  ${px(SAMPLE_INVALIDATION)}` : ''}
          </text>
        </svg>
      </div>
      <div className="h-0.5 bg-[#1D1930]">
        <div className="h-0.5 bg-[#7C5CFF]" style={{ width: `${(shown / bars.length) * 100}%` }} />
      </div>
      <div className="flex min-h-[48px] items-center justify-between py-1 pl-4 pr-2">
        <span className="text-[13px] text-[#A9A4C4]">
          Sample: {done ? 'drag the chart or its scales' : inside ? `price is in the ${LEVEL[inside.type].name.toLowerCase()}` : 'price moves between the zones'}
        </span>
        <button type="button" className="ze-tb" onClick={play}>
          <Play size={15} /> Replay
        </button>
      </div>
    </section>
  )
}
