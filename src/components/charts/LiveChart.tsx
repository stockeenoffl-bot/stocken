import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronsRight,
  Copy,
  Loader2,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Rows3,
  Slash,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { aliceBlueService, type AliceBlueQuote, type HistoryResponse } from '@/services/aliceBlueService'
import { marketDataService } from '@/services/marketDataService'
import {
  IST_OFFSET,
  RANGES,
  TIMEFRAMES,
  bucketStart,
  fmtPrice,
  fromChartTime,
  isMarketOpenIST,
  toChartTime,
  type RangeKey,
  type Timeframe,
} from '@/lib/candles'
import { dayLevels, ema, vwap, type Bar } from '@/lib/indicators'
import { LEVEL, MAX_ZONES, hi, levelName, lo, px, rangeText, type ChartLevel, type LevelType } from '@/lib/levels'
import type { ChartDrawing, DrawingType } from '@/types/chart'
import { toast } from 'sonner'
import DrawingShape, { DEFAULT_COLOR, FIBS } from './DrawingShape'

export type { ChartDrawing }

const BAR_SECONDS: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1H': 3600,
  '4H': 14400,
  D: 86400,
  W: 604800,
  M: 2629800,
}
const INTRADAY = ['1m', '5m', '15m', '30m', '1H', '4H']
const QUICK_TF: Timeframe[] = ['1m', '5m', '15m', '1H', 'D']
const COLORS = [
  { hex: DEFAULT_COLOR, name: 'Yellow' },
  { hex: '#2BD9A8', name: 'Green' },
  { hex: '#FF7D93', name: 'Red' },
  { hex: '#6DB3FF', name: 'Blue' },
]
const UP = '#2BD9A8'
const DOWN = '#FF6680'
const volColor = (r: Bar) => (r.close >= r.open ? 'rgba(43,217,168,0.3)' : 'rgba(255,102,128,0.3)')

type IndicatorKey = 'vwap' | 'cpr' | 'piv' | 'ema'
const IND_KEY = 'zonal_edge_admin_indicators'
const IND_DEFAULT: Record<IndicatorKey, boolean> = { vwap: true, cpr: true, piv: false, ema: false }
const savedIndicators = () => {
  try {
    return { ...IND_DEFAULT, ...JSON.parse(localStorage.getItem(IND_KEY) || '{}') } as typeof IND_DEFAULT
  } catch {
    return IND_DEFAULT
  }
}

function countdown(tf: string, now = Math.floor(Date.now() / 1000)): string {
  const two = (n: number) => String(n).padStart(2, '0')
  if (INTRADAY.includes(tf)) {
    const len = BAR_SECONDS[tf]
    const left = Math.max(0, len - 1 - (Math.max(0, now - bucketStart(tf, now)) % len))
    return left >= 3600 ? `${Math.floor(left / 3600)}:${two(Math.floor((left % 3600) / 60))}:${two(left % 60)}` : `${two(Math.floor(left / 60))}:${two(left % 60)}`
  }
  if (tf === 'D') {
    const left = Math.max(0, Math.floor((now + IST_OFFSET) / 86400) * 86400 + 15.5 * 3600 - IST_OFFSET - now)
    return `${two(Math.floor(left / 3600))}:${two(Math.floor((left % 3600) / 60))}:${two(left % 60)}`
  }
  return ''
}

type Tool = 'cursor' | DrawingType | LevelType | 'inv'
const isLevelTool = (t: Tool): t is LevelType => t === 'bull' || t === 'bear' || t === 'liq'

const HINT: Partial<Record<Tool, string>> = {
  bull: 'Press and drag to mark the zone, or just tap',
  bear: 'Press and drag to mark the zone, or just tap',
  liq: 'Press and drag to mark the zone, or just tap',
  inv: 'Tap where the view fails',
  hline: 'Tap the price for the line',
  text: 'Tap where the text goes',
  line: 'Drag from start to end, or tap two points',
  arrow: 'Drag from start to end, or tap two points',
  zone: 'Drag across the area, or tap two corners',
  fib: 'Drag from swing start to swing end, or tap both',
}

/** Everything the admin can change on the chart. Members get none of this. */
export interface ChartEditing {
  /** Called once right before a change, so the page can keep an undo step. */
  onBegin: () => void
  onLevels: (levels: ChartLevel[]) => void
  onInvalidation: (price: number) => void
  onDrawings: (drawings: ChartDrawing[]) => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
}

interface LiveChartProps {
  symbol: string
  defaultTimeframe?: Timeframe
  defaultRange?: RangeKey
  levels?: ChartLevel[]
  invalidation?: number | null
  drawings?: ChartDrawing[]
  /** Admin only: drawing tools, zone marking and private indicators. */
  editing?: ChartEditing
  /** Level to highlight. */
  hot?: string | null
  onViewChange?: (v: { timeframe: Timeframe; range: RangeKey }) => void
  onQuote?: (q: AliceBlueQuote, dir: 'up' | 'down' | 'flat') => void
  /** Tailwind height classes for the plot. */
  plotClass?: string
  /** Change this to play the "published" sweep. */
  sweepKey?: number
  className?: string
}

type Drag =
  | { kind: 'zone-new'; id: string; at: number; y: number; base: ChartLevel[]; type: LevelType }
  | { kind: 'zone-top' | 'zone-bottom' | 'zone-move'; id: string; from: number; z: ChartLevel }
  | { kind: 'inv'; from: number; inv: number }
  | { kind: 'draw-new'; id: string; single: boolean; second: boolean; x: number; y: number }
  | { kind: 'draw-a' | 'draw-b' | 'draw-move'; id: string; l: number; p: number; d: ChartDrawing }

export default function LiveChart({
  symbol,
  defaultTimeframe = '15m',
  defaultRange = '1W',
  levels = [],
  invalidation = null,
  drawings = [],
  editing,
  hot = null,
  onViewChange,
  onQuote,
  plotClass = 'h-[400px] lg:h-[566px]',
  sweepKey = 0,
  className = '',
}: LiveChartProps) {
  const editable = Boolean(editing)
  const wrapRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const lineRef = useRef<Partial<Record<'vwap' | 'ema9' | 'ema21', ISeriesApi<'Line'>>>>({})
  const dataRef = useRef<Bar[]>([])
  const fitNextRef = useRef(true)
  const lastPriceRef = useRef(0)

  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe)
  const [range, setRange] = useState<RangeKey>(defaultRange)
  const [clock, setClock] = useState(() => countdown(defaultTimeframe))
  const [fullscreen, setFullscreen] = useState(false)
  const [viewOpen, setViewOpen] = useState(false)
  const [showZones, setShowZones] = useState(true)
  const [manualScale, setManualScale] = useState(false)
  const [wipe, setWipe] = useState(0)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [meta, setMeta] = useState<Pick<HistoryResponse, 'source' | 'clamped' | 'marketOpen'> | null>(null)
  const [hover, setHover] = useState<Bar | null>(null)
  const [, setOverlayTick] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)

  // Admin state
  const [tool, setTool] = useState<Tool>('cursor')
  const [railOpen, setRailOpen] = useState(false)
  const [indOpen, setIndOpen] = useState(false)
  const [indicators, setIndicators] = useState(savedIndicators)
  const [weighted, setWeighted] = useState(false)
  const [daily, setDaily] = useState<Bar[]>([])
  const [magnet, setMagnet] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [touched, setTouched] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [cursor, setCursor] = useState('')

  // ---------------------------------------------------------------- indicators (admin chart only)
  const syncIndicators = useCallback(() => {
    const rows = dataRef.current
    const s = lineRef.current
    const on = (k: IndicatorKey) => editable && indicators[k] && rows.length > 1
    const put = (line: ISeriesApi<'Line'> | undefined, data: { time: number; value: number }[]) =>
      line?.setData(data as { time: UTCTimestamp; value: number }[])
    if (on('vwap') && INTRADAY.includes(timeframe)) {
      const v = vwap(rows)
      setWeighted(v.weighted)
      put(s.vwap, v.line)
    } else put(s.vwap, [])
    put(s.ema9, on('ema') ? ema(rows, 9) : [])
    put(s.ema21, on('ema') ? ema(rows, 21) : [])
  }, [editable, indicators, timeframe])

  useEffect(() => {
    syncIndicators()
  }, [syncIndicators])

  const toggleIndicator = (k: IndicatorKey) => {
    const next = { ...indicators, [k]: !indicators[k] }
    setIndicators(next)
    localStorage.setItem(IND_KEY, JSON.stringify(next))
  }

  // Yesterday's exact high, low and close come from daily candles
  const needDaily = editable && (indicators.cpr || indicators.piv)
  useEffect(() => {
    if (!needDaily) return
    let alive = true
    setDaily([])
    marketDataService
      .getHistory(symbol, 'D', '1M')
      .then((r) => alive && setDaily(r.candles.map((c) => ({ ...c, time: toChartTime(c.time) }))))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [needDaily, symbol])

  // Candle countdown, and a fresh candle exactly when the next one starts
  useEffect(() => {
    const tick = () => {
      const now = Math.floor(Date.now() / 1000)
      setClock(countdown(timeframe, now))
      const data = dataRef.current
      if (!candleRef.current || !data.length || !isMarketOpenIST() || !INTRADAY.includes(timeframe)) return
      const start = toChartTime(bucketStart(timeframe, now))
      const c = data[data.length - 1]
      if (start > c.time && c.close > 0) {
        const fresh = { time: start, open: c.close, high: c.close, low: c.close, close: c.close, volume: 0 }
        data.push(fresh)
        candleRef.current.update({ ...fresh, time: start as UTCTimestamp })
      }
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timeframe])

  useEffect(() => setTimeframe(defaultTimeframe), [defaultTimeframe])
  useEffect(() => setRange(defaultRange), [defaultRange])
  useEffect(() => {
    fitNextRef.current = true
    setSelectedId(null)
    setTool('cursor')
  }, [symbol])

  // ---------------------------------------------------------------- chart init
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#100E1B' },
        textColor: '#A9A4C4',
        fontSize: 11,
        fontFamily: "'Plus Jakarta Sans', 'Segoe UI', sans-serif",
        attributionLogo: false,
      },
      grid: { vertLines: { color: '#17142599' }, horzLines: { color: '#1B182B' } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#6F6892', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#332D4F' },
        horzLine: { color: '#6F6892', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#332D4F' },
      },
      rightPriceScale: { borderColor: '#1D1930', scaleMargins: { top: 0.08, bottom: 0.14 } },
      timeScale: { borderColor: '#1D1930', timeVisible: true, secondsVisible: false, rightOffset: 6, minBarSpacing: 0.6 },
      // With the automatic price scale, a vertical swipe scrolls the page instead
      handleScroll: { vertTouchDrag: false },
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
    })
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderVisible: false,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceLineColor: '#A996FF',
      priceLineStyle: LineStyle.Dotted,
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      lastValueVisible: false,
      priceLineVisible: false,
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } })
    const line = (color: string, lineWidth: 1 | 2) =>
      chart.addSeries(LineSeries, { color, lineWidth, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
    lineRef.current = { vwap: line('#F0A6FF', 2), ema9: line('#6DB3FF', 1), ema21: line('#FFAE52', 1) }
    chartRef.current = chart
    candleRef.current = candles
    volumeRef.current = volume

    const onCross = (p: MouseEventParams) => {
      const d = p.seriesData.get(candles) as Bar | undefined
      setHover(d && typeof d.open === 'number' ? d : null)
    }
    chart.subscribeCrosshairMove(onCross)

    // Zones and drawings sit on top of the canvas. Redraw them whenever the view really
    // moved: price scale drags and pinches have no event of their own.
    let raf = 0
    let sig = ''
    let wasManual = false
    const watch = () => {
      raf = requestAnimationFrame(watch)
      const c = dataRef.current[dataRef.current.length - 1]
      if (!c) return
      const r = chart.timeScale().getVisibleLogicalRange()
      const manual = chart.priceScale('right').options().autoScale === false
      const next = [c.close, candles.priceToCoordinate(c.close), candles.priceToCoordinate(c.close * 1.002), r?.from, r?.to, chart.timeScale().width(), el.clientHeight].join()
      if (next !== sig) {
        sig = next
        setOverlayTick((t) => t + 1)
      }
      if (manual !== wasManual) {
        wasManual = manual
        setManualScale(manual)
        chart.applyOptions({ handleScroll: { vertTouchDrag: manual } })
      }
    }
    raf = requestAnimationFrame(watch)

    return () => {
      cancelAnimationFrame(raf)
      chart.unsubscribeCrosshairMove(onCross)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      lineRef.current = {}
      dataRef.current = []
    }
  }, [])

  // ---------------------------------------------------------------- history
  const showLatest = useCallback(() => {
    const chart = chartRef.current
    const n = dataRef.current.length
    if (!chart || !n) return
    // Comfortable candle width; the rest of the range is a drag away
    const bars = Math.max(30, Math.floor(chart.timeScale().width() / 7.5))
    chart.priceScale('right').applyOptions({ autoScale: true })
    chart.timeScale().setVisibleLogicalRange({ from: n < bars * 0.5 ? -2 : Math.max(-2, n - bars + 6), to: n + 5 })
  }, [])

  const applyHistory = useCallback(
    (res: HistoryResponse) => {
      const rows: Bar[] = []
      let prev = -1
      for (const c of res.candles) {
        const t = toChartTime(c.time)
        if (t <= prev) continue
        prev = t
        rows.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })
      }
      const chart = chartRef.current
      const series = candleRef.current
      const volume = volumeRef.current
      if (!chart || !series || !volume) return
      const old = dataRef.current
      const saved = fitNextRef.current ? null : chart.timeScale().getVisibleLogicalRange()
      const incremental =
        !fitNextRef.current &&
        old.length > 0 &&
        rows.length >= old.length &&
        rows[0].time === old[0].time &&
        rows[old.length - 1].time === old[old.length - 1].time
      const hasVolume = rows.some((r) => r.volume > 0)
      dataRef.current = rows

      if (incremental) {
        rows.forEach((r, i) => {
          const p = old[i]
          if (p && p.open === r.open && p.high === r.high && p.low === r.low && p.close === r.close && p.volume === r.volume) return
          const past = i < old.length - 1
          series.update({ ...r, time: r.time as UTCTimestamp }, past)
          if (hasVolume) volume.update({ time: r.time as UTCTimestamp, value: r.volume, color: volColor(r) }, past)
        })
      } else {
        series.setData(rows.map((r) => ({ ...r, time: r.time as UTCTimestamp })))
        volume.setData(hasVolume ? rows.map((r) => ({ time: r.time as UTCTimestamp, value: r.volume, color: volColor(r) })) : [])
      }
      if (rows.length) lastPriceRef.current = rows[rows.length - 1].close
      syncIndicators()

      if (fitNextRef.current) {
        fitNextRef.current = false
        showLatest()
        setWipe((w) => w + 1)
      } else if (saved && !incremental) {
        const shift = old.length && rows.length ? Math.max(0, rows.findIndex((r) => r.time >= old[0].time)) : 0
        chart.timeScale().setVisibleLogicalRange({ from: saved.from + shift, to: saved.to + shift })
      }
    },
    [syncIndicators, showLatest]
  )
  // Toggling an indicator must not reload the candles
  const applyRef = useRef(applyHistory)
  applyRef.current = applyHistory
  const syncRef = useRef(syncIndicators)
  syncRef.current = syncIndicators

  const viewKeyRef = useRef('')
  useEffect(() => {
    let cancelled = false
    const viewKey = `${symbol}|${timeframe}|${range}`
    if (viewKeyRef.current !== viewKey) {
      viewKeyRef.current = viewKey
      fitNextRef.current = true
    }
    setLoading(true)
    setError(null)
    marketDataService
      .getHistory(symbol, timeframe, range)
      .then((res) => {
        if (cancelled) return
        applyRef.current(res)
        setMeta({ source: res.source, clamped: res.clamped, marketOpen: res.marketOpen })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        dataRef.current = []
        candleRef.current?.setData([])
        volumeRef.current?.setData([])
        syncRef.current()
        setOverlayTick((t) => t + 1)
        setError(e instanceof Error && e.message ? e.message : 'Could not load market data')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    // Keep finished candles in step with the exchange while the market is open
    const id = setInterval(() => {
      if (document.hidden || !isMarketOpenIST()) return
      marketDataService
        .getHistory(symbol, timeframe, range)
        .then((res) => {
          if (!cancelled) applyRef.current(res)
        })
        .catch(() => undefined)
    }, 5000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [symbol, timeframe, range, reloadKey])

  // ---------------------------------------------------------------- live ticks
  const quoteCb = useRef(onQuote)
  quoteCb.current = onQuote
  useEffect(() => {
    let shown = 0
    return aliceBlueService.subscribeQuotes([symbol], (quotes, m) => {
      const q = quotes.find((x) => x.symbol === symbol)
      if (!q) return
      quoteCb.current?.(q, !shown || q.ltp === shown ? 'flat' : q.ltp > shown ? 'up' : 'down')
      shown = q.ltp

      const series = candleRef.current
      const data = dataRef.current
      if (!series || !data.length || (!m.marketOpen && !isMarketOpenIST())) return
      const start = toChartTime(bucketStart(timeframe, Math.floor(Date.now() / 1000)))
      const c = data[data.length - 1]
      // Guard against a bad tick (e.g. a stale/other-instrument price) blowing up the chart.
      // Stale quotes are already dropped in aliceBlueService; an index cannot really
      // move 3% between two ticks, so anything bigger is treated as bad data.
      if (q.stale || !(q.ltp > 0) || !(c.close > 0) || Math.abs(q.ltp - c.close) / c.close >= 0.03) return
      lastPriceRef.current = q.ltp
      if (start > c.time) {
        const fresh = { time: start, open: c.close, high: Math.max(c.close, q.ltp), low: Math.min(c.close, q.ltp), close: q.ltp, volume: 0 }
        data.push(fresh)
        series.update({ ...fresh, time: start as UTCTimestamp })
      } else if (start === c.time) {
        c.high = Math.max(c.high, q.ltp)
        c.low = Math.min(c.low, q.ltp)
        c.close = q.ltp
        series.update({ ...c, time: c.time as UTCTimestamp })
      } else return
      syncRef.current()
    })
  }, [symbol, timeframe])

  // ---------------------------------------------------------------- coordinates
  const timeToLogical = (t: number): number | null => {
    const arr = dataRef.current
    if (!arr.length) return null
    const bar = BAR_SECONDS[timeframe] || 900
    let a = 0
    let b = arr.length
    while (a < b) {
      const mid = (a + b) >> 1
      if (arr[mid].time < t) a = mid + 1
      else b = mid
    }
    if (a < arr.length && arr[a].time === t) return a
    if (a === 0) return (t - arr[0].time) / bar
    if (a === arr.length) return arr.length - 1 + (t - arr[arr.length - 1].time) / bar
    return a - 1 + (t - arr[a - 1].time) / (arr[a].time - arr[a - 1].time)
  }
  const logicalToTime = (l: number): number => {
    const arr = dataRef.current
    const bar = BAR_SECONDS[timeframe] || 900
    if (!arr.length) return 0
    if (l <= 0) return arr[0].time + l * bar
    if (l >= arr.length - 1) return arr[arr.length - 1].time + (l - arr.length + 1) * bar
    const i = Math.floor(l)
    return arr[i].time + (l - i) * (arr[i + 1].time - arr[i].time)
  }
  /** `chartTime` is IST shifted, like the candles. */
  const xOf = (chartTime: number): number | null => {
    const l = timeToLogical(chartTime)
    const ts = chartRef.current?.timeScale()
    if (l === null || !ts) return null
    // logicalToCoordinate needs whole numbers, so interpolate between two candles
    const i = Math.floor(l)
    const a = ts.logicalToCoordinate(i as never)
    const b = ts.logicalToCoordinate((i + 1) as never)
    return a === null || b === null ? null : a + (b - a) * (l - i)
  }
  const yOf = (p: number): number | null => candleRef.current?.priceToCoordinate(p) ?? null
  const logicalAt = (x: number) => {
    const ts = chartRef.current!.timeScale()
    const a = Number(ts.logicalToCoordinate(0 as never) ?? 0)
    const step = Number(ts.logicalToCoordinate(1 as never) ?? 1) - a || 1
    return (x - a) / step
  }
  const priceAt = (y: number) => Number(candleRef.current?.coordinateToPrice(y) ?? 0)
  const plotW = chartRef.current?.timeScale().width() ?? 0
  const plotH = Math.max(0, (containerRef.current?.clientHeight ?? 0) - (chartRef.current?.timeScale().height() ?? 0))

  const snapZone = (p: number) => Math.round(p / 5) * 5
  /** Point in data terms, optionally snapped to the nearest candle high/low/open/close. */
  const dataAt = (x: number, y: number) => {
    const l = logicalAt(x)
    let price = priceAt(y)
    const bar = dataRef.current[Math.max(0, Math.min(dataRef.current.length - 1, Math.round(l)))]
    if (magnet && bar) {
      let best = 20
      for (const c of [bar.high, bar.low, bar.open, bar.close]) {
        const d = Math.abs((yOf(c) ?? 1e6) - y)
        if (d < best) {
          best = d
          price = c
        }
      }
    }
    return { time: fromChartTime(Math.round(logicalToTime(l))), price: Math.round(price * 2) / 2 }
  }
  const drawPx = (d: ChartDrawing) => {
    const x1 = xOf(toChartTime(d.time1))
    const x2 = xOf(toChartTime(d.time2))
    const y1 = yOf(d.price1)
    const y2 = yOf(d.price2)
    return x1 === null || x2 === null || y1 === null || y2 === null ? null : { x1, x2, y1, y2 }
  }

  // ---------------------------------------------------------------- keep zones in view
  const [dragging, setDragging] = useState(false)
  const levelKey = levels.map((z) => `${z.from}-${z.to}`).join() + invalidation
  useEffect(() => {
    const s = candleRef.current
    if (!s || dragging) return
    const marks = showZones ? [...levels.map((z) => [lo(z), hi(z)]), [invalidation ?? 0, invalidation ?? 0]].filter(([a]) => a > 0) : []
    s.applyOptions({
      // Nearby levels stretch the automatic price scale; far ones would squash the candles
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original()
        if (!info?.priceRange) return info
        let { minValue, maxValue } = info.priceRange
        const reach = Math.max((maxValue - minValue) * 0.8, maxValue * 0.004)
        const near = marks.filter(([a, b]) => b > info.priceRange!.minValue - reach && a < info.priceRange!.maxValue + reach).flat()
        minValue = Math.min(minValue, ...near)
        maxValue = Math.max(maxValue, ...near)
        return { ...info, priceRange: { minValue, maxValue } }
      },
    })
    let line: IPriceLine | null = null
    if (showZones && invalidation)
      line = s.createPriceLine({
        price: invalidation,
        color: '#FFAE52',
        lineVisible: false,
        axisLabelVisible: true,
        axisLabelColor: '#FFAE52',
        axisLabelTextColor: '#08070F',
        title: '',
      })
    return () => {
      if (line && candleRef.current === s) s.removePriceLine(line)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelKey, showZones, dragging])

  // ---------------------------------------------------------------- admin: pointer work
  // Runs before the chart sees a press. A press that hits a grip, a drawing or an active
  // tool is ours; everything else stays with the chart, so drag, pinch and wheel feel native.
  const drag = useRef<Drag | null>(null)
  const half = useRef<string | null>(null)
  const began = useRef(false)

  const begin = () => {
    if (began.current) return
    began.current = true
    editing?.onBegin()
  }
  const patchDrawing = (id: string, f: (d: ChartDrawing) => ChartDrawing) =>
    editing?.onDrawings(drawings.map((d) => (d.id === id ? f(d) : d)))

  const pickTool = (t: Tool) => {
    if (half.current) {
      editing?.onDrawings(drawings.filter((d) => d.id !== half.current))
      half.current = null
      setWaiting(false)
    }
    setTool(t)
    setSelectedId(null)
    setIndOpen(false)
    setViewOpen(false)
  }

  const hitDrawing = (x: number, y: number): { id: string; kind: 'draw-a' | 'draw-b' | 'draw-move' } | null => {
    const near = (x1: number, y1: number, x2: number, y2: number) => {
      const dx = x2 - x1
      const dy = y2 - y1
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)))
      return Math.hypot(x - x1 - t * dx, y - y1 - t * dy)
    }
    for (const d of [...drawings].reverse()) {
      const q = drawPx(d)
      if (!q) continue
      const { x1, x2, y1, y2 } = q
      const l = Math.min(x1, x2)
      const r = Math.max(x1, x2)
      const two = d.type !== 'hline' && d.type !== 'text'
      if (selectedId === d.id && two) {
        if (Math.hypot(x - x1, y - y1) < 18) return { id: d.id, kind: 'draw-a' }
        if (Math.hypot(x - x2, y - y2) < 18) return { id: d.id, kind: 'draw-b' }
      }
      const ok =
        d.type === 'hline'
          ? Math.abs(y - y1) < 9
          : d.type === 'text'
            ? x > x1 - 10 && x < x1 + 16 + (d.text || 'Text').length * 7 && Math.abs(y - y1 + 4) < 15
            : d.type === 'zone'
              ? Math.min(near(x1, y1, x2, y1), near(x1, y2, x2, y2), near(x1, y1, x1, y2), near(x2, y1, x2, y2)) < 9 ||
                (selectedId === d.id && x > l && x < r && y > Math.min(y1, y2) && y < Math.max(y1, y2))
              : d.type === 'fib'
                ? x > l && x < r && FIBS.some((f) => Math.abs(y - (y1 + (y2 - y1) * f)) < 7)
                : near(x1, y1, x2, y2) < 10
      if (ok) return { id: d.id, kind: 'draw-move' }
    }
    return null
  }
  const hitLevel = (y: number, reach: number): { kind: 'zone-top' | 'zone-bottom' | 'zone-move' | 'inv'; id: string } | null => {
    if (!showZones) return null
    let best: ReturnType<typeof hitLevel> = null
    let dist = reach
    const test = (p: number, kind: 'zone-top' | 'zone-bottom' | 'inv', id: string) => {
      const d = Math.abs((yOf(p) ?? 1e6) - y)
      if (d < dist) {
        dist = d
        best = { kind, id }
      }
    }
    if (invalidation) test(invalidation, 'inv', 'inv')
    for (const z of levels) {
      test(hi(z), 'zone-top', z.id)
      test(lo(z), 'zone-bottom', z.id)
    }
    if (best) return best
    const body = zoneUnder(y)
    return body && body.id === touched ? { kind: 'zone-move', id: body.id } : null
  }
  const zoneUnder = (y: number) => {
    const p = priceAt(y)
    return levels.find((z) => p >= lo(z) && p <= hi(z)) || null
  }

  /** Returns true when the press belongs to a tool or a grip. */
  const onDown = (x: number, y: number, touch: boolean): boolean => {
    if (!editing || !dataRef.current.length || x > plotW || y > plotH) return false
    began.current = false
    if (tool === 'cursor') {
      const d = hitDrawing(x, y)
      if (d) {
        drag.current = { kind: d.kind, id: d.id, l: logicalAt(x), p: priceAt(y), d: drawings.find((q) => q.id === d.id)! }
        setSelectedId(d.id)
        return true
      }
      setSelectedId(null)
      const z = hitLevel(y, touch ? 16 : 8)
      if (!z) return false
      if (z.kind === 'inv') drag.current = { kind: 'inv', from: priceAt(y), inv: invalidation! }
      else {
        drag.current = { kind: z.kind, id: z.id, from: priceAt(y), z: levels.find((q) => q.id === z.id)! }
        setTouched(z.id)
      }
      setDragging(true)
      return true
    }
    if ((tool === 'bull' || tool === 'bear') && levels.filter((z) => z.type === tool).length >= MAX_ZONES[tool]) {
      toast.info(`You can have ${MAX_ZONES[tool]} ${LEVEL[tool].short.toLowerCase()} zones. Remove one first.`)
      setTool('cursor')
      return true
    }
    begin()
    if (tool === 'inv') {
      const at = snapZone(priceAt(y))
      editing.onInvalidation(at)
      drag.current = { kind: 'inv', from: at, inv: at }
      setDragging(true)
      return true
    }
    if (isLevelTool(tool)) {
      const at = snapZone(priceAt(y))
      const id = `z${Date.now()}`
      // Members see one liquidity zone, so a new one takes its place
      const base = tool === 'liq' ? levels.filter((z) => z.type !== 'liq') : levels
      drag.current = { kind: 'zone-new', id, at, y, base, type: tool }
      editing.onLevels([...base, { id, type: tool, from: at, to: at }])
      setTouched(id)
      setDragging(true)
      return true
    }
    const at = dataAt(x, y)
    if (half.current) {
      const id = half.current
      half.current = null
      setWaiting(false)
      drag.current = { kind: 'draw-new', id, single: false, second: true, x, y }
      patchDrawing(id, (d) => ({ ...d, time2: at.time, price2: at.price }))
      return true
    }
    const id = `d_${Date.now()}`
    drag.current = { kind: 'draw-new', id, single: tool === 'hline' || tool === 'text', second: false, x, y }
    editing.onDrawings([
      ...drawings,
      {
        id,
        type: tool as DrawingType,
        time1: at.time,
        price1: at.price,
        time2: at.time,
        price2: at.price,
        color: DEFAULT_COLOR,
        lineStyle: tool === 'hline' ? 'dashed' : 'solid',
        ...(tool === 'text' ? { text: 'Text' } : {}),
      },
    ])
    setSelectedId(id)
    return true
  }

  const onMove = (x: number, y: number) => {
    const g = drag.current
    if (!g || !editing) return
    const cx = Math.max(0, Math.min(plotW, x))
    const cy = Math.max(0, Math.min(plotH, y))
    const p = priceAt(cy)
    if (g.kind === 'zone-new') {
      const b = snapZone(p)
      editing.onLevels([...g.base, { id: g.id, type: g.type, from: Math.min(g.at, b), to: Math.max(g.at, b) }])
    } else if (g.kind === 'inv') {
      const next = snapZone(g.inv + p - g.from)
      if (next === invalidation) return
      begin()
      editing.onInvalidation(next)
    } else if (g.kind === 'draw-new') {
      const at = dataAt(cx, cy)
      patchDrawing(g.id, (d) =>
        g.single ? { ...d, time1: at.time, price1: at.price, time2: at.time, price2: at.price } : { ...d, time2: at.time, price2: at.price }
      )
    } else if (g.kind === 'draw-move') {
      const dl = logicalAt(cx) - g.l
      const dp = p - g.p
      if (!began.current && Math.abs(dl) < 0.2 && Math.abs((yOf(g.p) ?? 0) - cy) < 3) return
      begin()
      const shift = (t: number) => fromChartTime(Math.round(logicalToTime((timeToLogical(toChartTime(t)) ?? 0) + dl)))
      const price = (v: number) => Math.round((v + dp) * 2) / 2
      patchDrawing(g.id, (d) => ({ ...d, time1: shift(g.d.time1), time2: shift(g.d.time2), price1: price(g.d.price1), price2: price(g.d.price2) }))
    } else if (g.kind === 'draw-a' || g.kind === 'draw-b') {
      begin()
      const at = dataAt(cx, cy)
      patchDrawing(g.id, (d) => (g.kind === 'draw-a' ? { ...d, time1: at.time, price1: at.price } : { ...d, time2: at.time, price2: at.price }))
    } else {
      const by = snapZone(p - g.from)
      const a = lo(g.z)
      const b = hi(g.z)
      const next =
        g.kind === 'zone-top'
          ? { from: a, to: Math.max(a + 5, snapZone(b + p - g.from)) }
          : g.kind === 'zone-bottom'
            ? { from: Math.min(b - 5, snapZone(a + p - g.from)), to: b }
            : { from: a + by, to: b + by }
      const now = levels.find((z) => z.id === g.id)
      if (!now || (lo(now) === next.from && hi(now) === next.to)) return
      begin()
      editing.onLevels(levels.map((z) => (z.id === g.id ? { ...z, ...next } : z)))
    }
  }

  const onUp = (x: number, y: number) => {
    const g = drag.current
    drag.current = null
    setDragging(false)
    if (!g || !editing) return
    if (g.kind === 'draw-new') {
      if (!g.single && !g.second && Math.hypot(x - g.x, y - g.y) < 6) {
        half.current = g.id
        setWaiting(true)
        return
      }
      setTool('cursor')
    } else if (g.kind === 'zone-new') {
      const z = levels.find((q) => q.id === g.id)
      if (z && hi(z) - lo(z) < 10) {
        const pad = Math.max(5, snapZone(g.at * 0.001))
        editing.onLevels(levels.map((q) => (q.id === g.id ? { ...q, from: g.at - pad, to: g.at + pad } : q)))
      }
      setTool('cursor')
    } else if (g.kind === 'inv') setTool('cursor')
  }

  const handlers = useRef({ onDown, onMove, onUp, hover: (_x: number, _y: number) => {}, click: (_y: number) => {} })
  handlers.current = {
    onDown,
    onMove,
    onUp,
    hover: (x, y) => {
      if (tool !== 'cursor') return setCursor('crosshair')
      if (x > plotW || y > plotH) return setCursor('')
      const d = hitDrawing(x, y)
      const z = d ? null : hitLevel(y, 8)
      setCursor(d ? (d.kind === 'draw-move' ? 'move' : 'grab') : z ? (z.kind === 'zone-move' ? 'grab' : 'ns-resize') : '')
    },
    click: (y) => setTouched(zoneUnder(y)?.id ?? null),
  }
  const stageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = stageRef.current
    if (!el || !editable) return
    let mine: number | null = null
    let press: { x: number; y: number } | null = null
    const at = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const down = (e: PointerEvent) => {
      if (mine !== null || e.button > 0) return
      const p = at(e)
      press = p
      if (!handlers.current.onDown(p.x, p.y, e.pointerType === 'touch')) return
      mine = e.pointerId
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* the pointer is already gone */
      }
    }
    const move = (e: PointerEvent) => {
      const p = at(e)
      if (mine === e.pointerId) handlers.current.onMove(p.x, p.y)
      else if (e.pointerType === 'mouse' && !e.buttons) handlers.current.hover(p.x, p.y)
    }
    const up = (e: PointerEvent) => {
      const p = at(e)
      if (mine === e.pointerId) {
        mine = null
        handlers.current.onUp(p.x, p.y)
      } else if (press && Math.hypot(p.x - press.x, p.y - press.y) < 5) handlers.current.click(p.y)
      press = null
    }
    // The chart listens to mouse and touch events, which follow the pointer event
    const block = (e: Event) => {
      if (mine === null) return
      e.stopPropagation()
      if (e.cancelable) e.preventDefault()
    }
    el.addEventListener('pointerdown', down, true)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    for (const t of ['mousedown', 'touchstart', 'touchmove']) el.addEventListener(t, block, { capture: true, passive: false })
    return () => {
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      for (const t of ['mousedown', 'touchstart', 'touchmove']) el.removeEventListener(t, block, true)
    }
  }, [editable])

  const selected = drawings.find((d) => d.id === selectedId) || null
  const changeSelected = (patch: Partial<ChartDrawing>) => {
    editing?.onBegin()
    patchDrawing(selected!.id, (d) => ({ ...d, ...patch }))
  }
  const removeSelected = () => {
    editing?.onBegin()
    editing?.onDrawings(drawings.filter((d) => d.id !== selectedId))
    setSelectedId(null)
  }

  // ---------------------------------------------------------------- keyboard
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (viewOpen || indOpen) {
        setViewOpen(false)
        setIndOpen(false)
      } else if (tool !== 'cursor') pickTool('cursor')
      else if (selectedId) setSelectedId(null)
      else setFullscreen(false)
      return
    }
    const tag = (e.target as HTMLElement | null)?.tagName
    if (!editing || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    const key = e.key.toLowerCase()
    if ((key === 'delete' || key === 'backspace') && selectedId) {
      e.preventDefault()
      removeSelected()
    } else if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) editing.onRedo()
      else editing.onUndo()
    }
  }
  const keyRef = useRef(onKey)
  keyRef.current = onKey
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  useEffect(() => {
    if (!fullscreen) return
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = old
    }
  }, [fullscreen])

  // ---------------------------------------------------------------- view helpers
  const changeView = (tf: Timeframe, r: RangeKey) => {
    setTimeframe(tf)
    setRange(r)
    setViewOpen(false)
    onViewChange?.({ timeframe: tf, range: r })
  }
  const zoom = (f: number) => {
    const ts = chartRef.current?.timeScale()
    const r = ts?.getVisibleLogicalRange()
    if (ts && r) ts.setVisibleLogicalRange({ from: r.to - (r.to - r.from) * f, to: r.to })
  }

  const rows = dataRef.current
  const last = rows[rows.length - 1]
  const lastX = last ? xOf(last.time) : null
  const lastY = last ? yOf(last.close) : null
  const live = isMarketOpenIST() && meta?.marketOpen !== false && !error
  const bar = hover || last
  const pivotDays = useMemo(
    () => (needDaily && INTRADAY.includes(timeframe) ? dayLevels(dataRef.current, daily) : []),
    // `loading` and `wipe` change when a new set of candles arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needDaily, timeframe, daily, loading, wipe, last?.time]
  )
  const highlighted = hot ?? (editable ? touched : null)

  const pivotShapes = pivotDays.map((d) => {
    const x1 = xOf(d.start)
    const x2 = d.end === null ? plotW : xOf(d.end)
    if (x1 === null || x2 === null || x2 < 0 || x1 > plotW) return null
    const row = (p: number, color: string, t: string, dash = '5 4') => {
      const y = yOf(p)
      return y === null ? null : (
        <g key={t}>
          <line x1={x1} x2={x2} y1={y} y2={y} stroke={color} strokeDasharray={dash} strokeOpacity={0.85} />
          {d.end === null && (
            <text x={plotW - 5} y={y - 3} textAnchor="end" fill={color} fontSize={10.5} fontWeight={800} stroke="#08070F" strokeWidth={3} paintOrder="stroke">
              {t}
            </text>
          )}
        </g>
      )
    }
    const top = yOf(d.tc)
    const bottom = yOf(d.bc)
    return (
      <g key={d.start}>
        {indicators.cpr && top !== null && bottom !== null && (
          <>
            <rect x={x1} y={top} width={Math.max(0, x2 - x1)} height={Math.max(1, bottom - top)} fill="#F2D16B" fillOpacity={0.1} />
            {row(d.tc, '#F2D16B', 'TC', '0')}
            {row(d.bc, '#F2D16B', 'BC', '0')}
          </>
        )}
        {row(d.p, '#F2D16B', 'P')}
        {indicators.piv && d.r.map((p, i) => row(p, '#FF9DB0', `R${i + 1}`))}
        {indicators.piv && d.s.map((p, i) => row(p, '#7BE8C8', `S${i + 1}`))}
      </g>
    )
  })

  const railBtn = (t: Tool, icon: React.ReactNode, title: string) => (
    <button
      key={t}
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={tool === t}
      onClick={() => pickTool(t)}
      className={`grid h-11 w-11 flex-none place-items-center rounded-[9px] transition-colors lg:h-[39px] lg:w-[39px] ${
        tool === t ? 'bg-[#2C2550] text-white' : 'text-[#A9A4C4] hover:bg-[#1B172C] hover:text-white'
      }`}
    >
      {icon}
    </button>
  )

  return (
    <section
      aria-label={`${symbol} chart`}
      className={`flex select-none flex-col overflow-hidden border border-[#231F38] bg-[#100E1B] ${
        fullscreen ? 'fixed inset-0 z-[70] h-[100dvh] border-0' : `relative rounded-[14px] ${className}`
      }`}
    >
      {editing && (
        <div role="group" aria-label="Mark levels on the chart" className="flex items-center gap-1.5 border-b border-[#1D1930] px-2.5 py-2">
          {(['bull', 'bear', 'liq', 'inv'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tool === t}
              onClick={() => pickTool(tool === t ? 'cursor' : t)}
              className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border text-[12.5px] font-bold transition-all active:scale-95 lg:min-h-[36px] lg:flex-none lg:px-3 lg:text-[13px] ${
                tool === t ? 'border-[#7C5CFF] bg-[#2C2550]' : 'border-transparent bg-[#161326] hover:bg-[#1F1A33]'
              } ${t === 'inv' ? 'c-inv' : LEVEL[t].text}`}
            >
              <span className="ze-dot hidden sm:block" />
              {t === 'inv' ? 'Invalidation' : LEVEL[t].short}
            </button>
          ))}
        </div>
      )}

      {/* ------------------------------------------------ toolbar */}
      <div className="flex min-h-[46px] items-center gap-0.5 border-b border-[#1D1930] px-2 py-1 lg:gap-1.5 lg:px-2.5">
        <div role="group" aria-label="Candle time" className={`ze-seg ${editable ? '!hidden lg:!inline-flex' : ''}`}>
          {QUICK_TF.map((t) => (
            <button key={t} type="button" aria-pressed={timeframe === t} className={timeframe === t ? 'on' : ''} onClick={() => changeView(t, range)}>
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`ze-tb ${viewOpen || !QUICK_TF.includes(timeframe) ? 'on' : ''}`}
          aria-label="More candle times and history"
          aria-expanded={viewOpen}
          onClick={() => {
            setViewOpen(!viewOpen)
            setIndOpen(false)
          }}
        >
          <span className={editable || !QUICK_TF.includes(timeframe) ? '' : 'hidden lg:inline'}>
            {editable ? <span className="lg:hidden">{timeframe}</span> : null}
            <span className={editable ? 'hidden lg:inline' : ''}>{QUICK_TF.includes(timeframe) ? range : timeframe}</span>
          </span>
          <ChevronDown size={15} />
        </button>
        {editable && (
          <button
            type="button"
            className={`ze-tb ${indOpen ? 'on' : ''}`}
            aria-label="Indicators"
            aria-expanded={indOpen}
            onClick={() => {
              setIndOpen(!indOpen)
              setViewOpen(false)
            }}
          >
            <TrendingUp size={17} /> <span className="hidden lg:inline">Indicators</span>
          </button>
        )}
        <button type="button" title="Show or hide zones" aria-label="Zones" aria-pressed={showZones} className={`ze-tb ${showZones ? 'on' : ''}`} onClick={() => setShowZones(!showZones)}>
          <Rows3 size={16} /> <span className="hidden lg:inline">Zones</span>
        </button>
        {bar && (
          <span className={`hidden min-w-0 gap-2.5 overflow-hidden whitespace-nowrap text-xs text-[#8F89AE] ${editable ? '2xl:flex' : 'xl:flex'}`}>
            {(['open', 'high', 'low', 'close'] as const).map((k) => (
              <span key={k}>
                {k[0].toUpperCase()} <span className="text-[#C6C1DD]">{fmtPrice(bar[k])}</span>
              </span>
            ))}
          </span>
        )}
        <span className="ml-auto flex items-center">
          <span
            className={`mr-1.5 hidden items-center gap-1.5 whitespace-nowrap text-xs font-bold sm:flex ${live ? 'c-bull' : 'text-[#8F89AE]'}`}
            title={live ? 'Prices are live from Alice Blue' : undefined}
          >
            <span className={`ze-dot ${live ? 'ze-pulse' : ''}`} />
            {loading ? 'Loading' : error ? 'No data' : live ? 'Live' : 'Market closed'}
          </span>
          {editing && (
            <>
              <button type="button" className={`ze-tb lg:!hidden ${railOpen ? 'on' : ''}`} aria-label="Drawing tools" aria-expanded={railOpen} onClick={() => setRailOpen(!railOpen)}>
                <Pencil size={17} />
              </button>
              <button type="button" className="ze-tb" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!editing.canUndo} onClick={editing.onUndo}>
                <Undo2 size={17} />
              </button>
              <button type="button" className="ze-tb !hidden sm:!inline-flex" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!editing.canRedo} onClick={editing.onRedo}>
                <Redo2 size={17} />
              </button>
            </>
          )}
          <button type="button" className="ze-tb !hidden lg:!inline-flex" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1.35)}>
            <Minus size={17} />
          </button>
          <button type="button" className="ze-tb !hidden lg:!inline-flex" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(0.74)}>
            <Plus size={17} />
          </button>
          <button type="button" className="ze-tb" aria-label="Jump to the latest candle" title="Jump to the latest candle" onClick={showLatest}>
            <ChevronsRight size={18} />
          </button>
          <button type="button" className="ze-tb" aria-label={fullscreen ? 'Close full screen' : 'Full screen'} title="Full screen" onClick={() => setFullscreen(!fullscreen)}>
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </span>
      </div>

      <div className={`relative flex flex-col lg:flex-row ${fullscreen ? 'min-h-0 flex-1' : ''}`}>
        {editable && (
          <div
            role="group"
            aria-label="Drawing tools"
            className={`ze-noscroll gap-0.5 overflow-auto border-[#1D1930] px-2 py-1 max-lg:border-b lg:flex lg:w-12 lg:flex-col lg:border-r lg:px-1 lg:py-1.5 ${railOpen ? 'flex' : 'hidden'}`}
          >
            {railBtn('cursor', <MousePointer2 size={18} />, 'Move and select')}
            {railBtn('line', <Slash size={18} />, 'Trend line')}
            {railBtn('arrow', <MoveUpRight size={18} />, 'Arrow')}
            {railBtn('hline', <Minus size={18} />, 'Horizontal line')}
            {railBtn('zone', <Square size={17} />, 'Box')}
            {railBtn('fib', <Rows3 size={18} />, 'Fibonacci levels')}
            {railBtn('text', <Type size={18} />, 'Text')}
            <button
              type="button"
              title="Snap drawings to candle highs and lows"
              aria-label="Snap drawings to candle highs and lows"
              aria-pressed={magnet}
              onClick={() => setMagnet(!magnet)}
              className={`grid h-11 w-11 flex-none place-items-center rounded-[9px] lg:h-[39px] lg:w-[39px] ${magnet ? 'bg-[#33240F] text-[#FFAE52]' : 'text-[#A9A4C4] hover:bg-[#1B172C] hover:text-white'}`}
            >
              <Magnet size={17} />
            </button>
            <button
              type="button"
              title="Remove all drawings"
              aria-label="Remove all drawings"
              disabled={!drawings.length}
              onClick={() => {
                editing?.onBegin()
                editing?.onDrawings([])
                setSelectedId(null)
              }}
              className="grid h-11 w-11 flex-none place-items-center rounded-[9px] text-[#A9A4C4] hover:bg-[#1B172C] hover:text-[#FF7D93] disabled:opacity-30 lg:mt-auto lg:h-[39px] lg:w-[39px]"
            >
              <Trash2 size={17} />
            </button>
          </div>
        )}

        <div ref={wrapRef} className={`relative min-w-0 ${fullscreen ? 'min-h-0 flex-1' : `flex-none lg:flex-1 ${plotClass}`}`}>
          <div ref={stageRef} className={`absolute inset-0 ${wipe ? `ze-wipe${wipe % 2}` : ''}`} style={{ cursor: cursor || undefined }}>
            <div ref={containerRef} className="absolute inset-0" />
            <svg width={plotW} height={plotH} className="pointer-events-none absolute left-0 top-0 z-[3] overflow-hidden" aria-hidden="true">
              {pivotShapes}
              {showZones &&
                levels.map((z) => {
                  const top = yOf(hi(z))
                  const bottom = yOf(lo(z))
                  if (top === null || bottom === null || !(lo(z) > 0)) return null
                  const { color } = LEVEL[z.type]
                  const h = Math.max(2, bottom - top)
                  const on = highlighted === z.id
                  return (
                    <g key={z.id}>
                      <g key={on && !editable ? 'hot' : 'calm'} className={on && !editable ? 'ze-hot' : ''}>
                        <rect x={-2} y={top} width={plotW + 4} height={h} fill={color} fillOpacity={on ? 0.24 : 0.14} stroke={color} strokeOpacity={0.6} />
                      </g>
                      <text x={9} y={h >= 19 ? top + 14 : top - 5} fill={color} fontSize={11.5} fontWeight={700} stroke="#08070F" strokeWidth={4} paintOrder="stroke">
                        {levelName(levels, z)}
                        {plotW > 520 ? `  ${rangeText(z)}` : ''}
                      </text>
                      {editable && tool === 'cursor' && (
                        <>
                          <rect x={plotW - 48} y={top - 3} width={34} height={6} rx={3} fill={color} stroke="#100E1B" strokeWidth={2} />
                          <rect x={plotW - 48} y={bottom - 3} width={34} height={6} rx={3} fill={color} stroke="#100E1B" strokeWidth={2} />
                        </>
                      )}
                    </g>
                  )
                })}
              {showZones &&
                invalidation !== null &&
                invalidation > 0 &&
                (() => {
                  const y = yOf(invalidation)
                  return y === null ? null : (
                    <g>
                      <line x1={0} x2={plotW} y1={y} y2={y} stroke="#FFAE52" strokeWidth={1.6} strokeDasharray="6 4" />
                      <text x={9} y={y + 15} fill="#FFAE52" fontSize={11.5} fontWeight={700} stroke="#08070F" strokeWidth={4} paintOrder="stroke">
                        Invalidation{plotW > 520 ? `  ${px(invalidation)}` : ''}
                      </text>
                      {editable && tool === 'cursor' && <rect x={plotW - 48} y={y - 3} width={34} height={6} rx={3} fill="#FFAE52" stroke="#100E1B" strokeWidth={2} />}
                    </g>
                  )
                })()}
              {drawings.map((d) => {
                const q = drawPx(d)
                return q && <DrawingShape key={d.id} d={d} {...q} width={plotW} selected={editable && d.id === selectedId} />
              })}
            </svg>
            {live && lastX !== null && lastY !== null && lastX < plotW && lastY > 0 && lastY < plotH && (
              <span
                className="ze-pulse pointer-events-none !absolute z-[4] -m-[3.5px] h-[7px] w-[7px] rounded-full bg-[#C9BDFF] text-[#A996FF]"
                style={{ left: lastX, top: lastY }}
              />
            )}
            {live && clock && lastY !== null && lastY > 0 && lastY < plotH - 30 && (
              <span
                title="Time left in this candle"
                className="pointer-events-none absolute right-0 z-[4] rounded-[4px] bg-[#1D1836] px-1.5 text-center text-[11px] font-bold leading-[17px] text-[#DAD6EA]"
                style={{ top: lastY + 11 }}
              >
                {clock}
              </span>
            )}
          </div>
          {sweepKey > 0 && <div key={sweepKey} className="ze-published pointer-events-none absolute inset-0 overflow-hidden" />}

          {manualScale && !error && (
            <button
              type="button"
              title="Fit the price scale again"
              className="absolute bottom-9 right-1.5 z-[5] min-h-[38px] rounded-[7px] bg-[#2C2550] px-3 text-xs font-bold text-white lg:min-h-[28px]"
              onClick={() => chartRef.current?.priceScale('right').applyOptions({ autoScale: true })}
            >
              Auto
            </button>
          )}

          {tool !== 'cursor' && (
            <div className="pointer-events-none absolute bottom-9 left-1/2 z-[6] w-max max-w-[90%] -translate-x-1/2 rounded-[10px] bg-[#EEECF8] px-3.5 py-2 text-center text-[13px] font-semibold text-[#14102A]">
              {waiting ? 'Now tap the second point' : HINT[tool]}
            </div>
          )}

          {selected && tool === 'cursor' && (
            <div className="ze-pop absolute left-1/2 top-2.5 z-[7] flex max-w-[calc(100%-12px)] -translate-x-1/2 items-center gap-0.5 p-1">
              <input
                className="ze-in !min-h-[38px] min-w-[84px] lg:!w-40"
                aria-label="Label for this drawing"
                placeholder="Add a label"
                maxLength={60}
                value={(selected.type === 'text' ? selected.text : selected.label) || ''}
                onChange={(e) => changeSelected(selected.type === 'text' ? { text: e.target.value } : { label: e.target.value })}
              />
              {COLORS.map((c) => (
                <button key={c.hex} type="button" aria-label={c.name} title={c.name} className="grid h-10 w-[30px] flex-none place-items-center" onClick={() => changeSelected({ color: c.hex })}>
                  <span
                    className="h-4 w-4 rounded-full"
                    style={{ background: c.hex, outline: (selected.color || DEFAULT_COLOR) === c.hex ? '2px solid #fff' : 'none', outlineOffset: 2 }}
                  />
                </button>
              ))}
              {selected.type !== 'text' && selected.type !== 'fib' && (
                <button
                  type="button"
                  className="ze-tb !hidden sm:!inline-flex"
                  onClick={() => changeSelected({ lineStyle: selected.lineStyle === 'dashed' ? 'solid' : 'dashed' })}
                >
                  {selected.lineStyle === 'dashed' ? 'Dashed' : 'Solid'}
                </button>
              )}
              <button
                type="button"
                className="ze-tb !hidden sm:!inline-flex"
                aria-label="Duplicate this drawing"
                title="Duplicate"
                onClick={() => {
                  const id = `d_${Date.now()}`
                  const up = Math.max(5, selected.price1 * 0.0012)
                  editing?.onBegin()
                  editing?.onDrawings([...drawings, { ...selected, id, price1: selected.price1 + up, price2: selected.price2 + up }])
                  setSelectedId(id)
                }}
              >
                <Copy size={15} />
              </button>
              <button type="button" className="ze-tb" aria-label="Delete this drawing" title="Delete" onClick={removeSelected}>
                <Trash2 size={16} />
              </button>
              <button type="button" className="ze-tb" aria-label="Done" title="Done" onClick={() => setSelectedId(null)}>
                <Check size={17} />
              </button>
            </div>
          )}

          {viewOpen && (
            <div className="ze-pop ze-popin absolute left-2 top-2 z-[8] w-[280px] max-w-[calc(100%-16px)] p-3.5">
              <strong className="text-[13px]">Candle time</strong>
              <div className="mt-1.5 grid grid-cols-5 gap-1">
                {TIMEFRAMES.map((t) => (
                  <button key={t} type="button" className={`ze-tb bg-[#1B172C] ${timeframe === t ? 'on' : ''}`} onClick={() => changeView(t, range)}>
                    {t}
                  </button>
                ))}
              </div>
              <strong className="mt-3.5 block text-[13px]">History to load</strong>
              <div className="mt-1.5 grid grid-cols-4 gap-1">
                {RANGES.map((r) => (
                  <button key={r} type="button" className={`ze-tb bg-[#1B172C] ${range === r ? 'on' : ''}`} onClick={() => changeView(timeframe, r)}>
                    {r}
                  </button>
                ))}
              </div>
              {meta?.clamped && <p className="mt-2.5 text-xs text-[#A9A4C4]">{timeframe} candles do not go back this far, so you see all there are.</p>}
              <button
                type="button"
                className="ze-tb mt-2 !px-0"
                onClick={() => {
                  setViewOpen(false)
                  setReloadKey((k) => k + 1)
                }}
              >
                <RefreshCw size={15} /> Load again
              </button>
            </div>
          )}

          {indOpen && (
            <div className="ze-pop ze-popin absolute left-2 top-2 z-[8] w-[290px] max-w-[calc(100%-16px)] px-3.5 py-2.5">
              <div className="flex items-center justify-between">
                <strong>Indicators</strong>
                <button type="button" className="ze-tb" aria-label="Close" onClick={() => setIndOpen(false)}>
                  <X size={17} />
                </button>
              </div>
              <p className="mb-1 text-xs text-[#A9A4C4]">Only admins see these. They are never published.</p>
              {(
                [
                  ['vwap', weighted ? 'VWAP' : 'Average price', '#F0A6FF', weighted ? 'Average traded price since the open' : 'Since the open. True VWAP needs volume, which an index does not have.'],
                  ['cpr', 'CPR', '#F2D16B', "Central pivot range from yesterday's candle"],
                  ['piv', 'Daily pivot points', '#FF9DB0', 'P, R1 to R3 and S1 to S3'],
                  ['ema', 'EMA 9 and 21', '#6DB3FF', 'Short-term trend'],
                ] as const
              ).map(([k, t, color, about]) => (
                <label key={k} className="flex cursor-pointer items-start gap-2.5 py-2">
                  <input type="checkbox" className="mt-0.5 h-[18px] w-[18px] flex-none accent-[#7C5CFF]" checked={indicators[k]} onChange={() => toggleIndicator(k)} />
                  <span>
                    <strong className="text-sm" style={{ color }}>
                      {t}
                    </strong>
                    <span className="block text-xs text-[#A9A4C4]">{about}</span>
                  </span>
                </label>
              ))}
              {!INTRADAY.includes(timeframe) && <p className="pb-1 text-xs c-inv">CPR, pivots and average price show on 1m to 4H candles.</p>}
            </div>
          )}

          {loading && !rows.length && (
            <div className="pointer-events-none absolute inset-0 z-[5] grid place-items-center bg-[#100E1B]">
              <span className="flex items-center gap-2 text-sm text-[#A9A4C4]">
                <Loader2 size={16} className="animate-spin" /> Loading {symbol}
              </span>
            </div>
          )}
          {error && !loading && (
            <div className="absolute inset-0 z-[5] grid place-items-center bg-[#100E1B]">
              <div className="max-w-sm p-5 text-center">
                <AlertTriangle className="mx-auto text-[#FFAE52]" size={28} />
                <p className="mt-3 font-bold">Live prices are not available right now</p>
                <p className="mt-1 text-sm text-[#A9A4C4]">
                  {!/not connected|session/i.test(error)
                    ? error
                    : editable
                      ? "The Alice Blue feed needs today's login."
                      : 'The price feed is offline. Charts come back by themselves once it is connected.'}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  {editable && (
                    <a href="/broker" className="ze-btn ze-pri">
                      Connect Alice Blue
                    </a>
                  )}
                  <button type="button" className="ze-btn ze-sec" onClick={() => setReloadKey((k) => k + 1)}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
