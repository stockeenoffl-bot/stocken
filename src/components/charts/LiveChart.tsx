import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type MouseEventParams,
} from 'lightweight-charts'
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronsRight,
  Clock,
  Copy,
  Crosshair,
  GitCommitHorizontal,
  Loader2,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Radio,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Slash,
  Square,
  Trash2,
  Type,
  Undo2,
  Wifi,
  WifiOff,
  X,
  Check,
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
import type { ChartDrawing, DrawingType, ZoneDefinition } from '@/types/chart'

export type { ChartDrawing, ZoneDefinition }

const BAR_SECONDS: Record<string, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1H': 3600,
  '4H': 14400,
  D: 86400,
  W: 604800,
  M: 2629800,
}

const MINUTES_MAP: Record<string, number> = {
  '1m': 1,
  '3m': 3,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1H': 60,
  '4H': 240,
}

const DRAWING_COLORS = [
  { hex: '#22C55E', name: 'Bullish Green' },
  { hex: '#EF4444', name: 'Bearish Red' },
  { hex: '#818CF8', name: 'Structure Indigo' },
  { hex: '#38BDF8', name: 'Breakout Cyan' },
  { hex: '#A855F7', name: 'Liquidity Purple' },
  { hex: '#F59E0B', name: 'Target Amber' },
]

const FIB_LEVELS = [
  { ratio: 0, label: '0.0', color: '#94A3B8' },
  { ratio: 0.236, label: '0.236', color: '#38BDF8' },
  { ratio: 0.382, label: '0.382', color: '#22C55E' },
  { ratio: 0.5, label: '0.5', color: '#F59E0B' },
  { ratio: 0.618, label: '0.618', color: '#EC4899' },
  { ratio: 0.786, label: '0.786', color: '#A855F7' },
  { ratio: 1, label: '1.0', color: '#94A3B8' },
]

type IndicatorKey = 'ema9' | 'ema21' | 'ema50' | 'vwap'

const INDICATOR_META: Record<IndicatorKey, { label: string; color: string; period?: number }> = {
  ema9: { label: 'EMA 9', color: '#38BDF8', period: 9 },
  ema21: { label: 'EMA 21', color: '#F59E0B', period: 21 },
  ema50: { label: 'EMA 50', color: '#A855F7', period: 50 },
  vwap: { label: 'VWAP', color: '#EC4899' },
}

export function getCandleCountdown(tf: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const mins = MINUTES_MAP[tf] || 0
  if (mins) {
    const duration = mins * 60
    const start = bucketStart(tf, nowSec)
    const elapsed = Math.max(0, nowSec - start)
    const rem = Math.max(0, duration - 1 - (elapsed % duration))
    const m = Math.floor(rem / 60)
    const s = rem % 60
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  if (tf === 'D') {
    const ist = nowSec + IST_OFFSET
    const dayStart = Math.floor(ist / 86400) * 86400
    const closeSec = dayStart + 15 * 3600 + 30 * 60 - IST_OFFSET
    const diff = Math.max(0, closeSec - nowSec)
    const h = Math.floor(diff / 3600)
    const m = Math.floor((diff % 3600) / 60)
    const s = diff % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return ''
}

function computeEMA(rows: Array<{ time: number; close: number }>, period: number) {
  if (rows.length < 2) return []
  const k = 2 / (period + 1)
  let ema = rows[0].close
  return rows.map((r, i) => {
    ema = i === 0 ? r.close : r.close * k + ema * (1 - k)
    return { time: r.time as UTCTimestamp, value: +ema.toFixed(2) }
  })
}

function computeVWAP(
  rows: Array<{ time: number; high: number; low: number; close: number; volume: number }>
) {
  if (!rows.length) return []
  let cumPV = 0
  let cumVol = 0
  let currentDay = -1
  return rows.map((r) => {
    const day = Math.floor(r.time / 86400)
    if (day !== currentDay) {
      currentDay = day
      cumPV = 0
      cumVol = 0
    }
    const typical = (r.high + r.low + r.close) / 3
    const vol = r.volume > 0 ? r.volume : 1
    cumPV += typical * vol
    cumVol += vol
    return { time: r.time as UTCTimestamp, value: +(cumPV / cumVol).toFixed(2) }
  })
}

function defaultColorForTool(t: DrawingType): string {
  switch (t) {
    case 'hline':
      return '#38BDF8'
    case 'zone':
      return '#22C55E'
    case 'fib':
      return '#F59E0B'
    case 'arrow':
      return '#22C55E'
    default:
      return '#818CF8'
  }
}

const QUICK_SYMBOLS = ['NIFTY 50', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'INDIA VIX']

type Tool = 'cursor' | DrawingType

interface LiveChartProps {
  symbol?: string
  defaultTimeframe?: Timeframe
  defaultRange?: RangeKey
  height?: number
  bullishZone?: ZoneDefinition
  bullishZones?: ZoneDefinition[]
  bearishZone?: ZoneDefinition
  bearishZones?: ZoneDefinition[]
  liquidityZone?: ZoneDefinition
  invalidationLevel?: number | string
  drawings?: ChartDrawing[]
  /** Admin-only: enables drawing tools. Users always get a read-only chart. */
  editable?: boolean
  onDrawingsChange?: (d: ChartDrawing[]) => void
  onViewChange?: (v: { timeframe: Timeframe; range: RangeKey }) => void
  allowSymbolChange?: boolean
  onSymbolChange?: (symbol: string) => void
}

const validZone = (z?: ZoneDefinition) => Boolean(z && z.from > 0 && z.to > 0)

export default function LiveChart({
  symbol = 'NIFTY 50',
  defaultTimeframe = '15m',
  defaultRange = '1W',
  height = 540,
  bullishZone,
  bullishZones,
  bearishZone,
  bearishZones,
  liquidityZone,
  invalidationLevel,
  drawings = [],
  editable = false,
  onDrawingsChange,
  onViewChange,
  allowSymbolChange = false,
  onSymbolChange,
}: LiveChartProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const indicatorSeriesRef = useRef<Partial<Record<IndicatorKey, ISeriesApi<'Line'>>>>({})
  const dataRef = useRef<
    Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>
  >([])
  const fitNextRef = useRef(true)
  const restoringRef = useRef(false)
  const rafRef = useRef(0)

  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe)
  const [range, setRange] = useState<RangeKey>(defaultRange)
  const [candleCountdown, setCandleCountdown] = useState<string>(() =>
    getCandleCountdown(defaultTimeframe)
  )
  const [lastTickTime, setLastTickTime] = useState<string>('')
  const [tickPulse, setTickPulse] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  // Editor & Indicator States
  const [tool, setTool] = useState<Tool>('cursor')
  const [activeColor, setActiveColor] = useState<string>('#818CF8')
  const [magnetSnap, setMagnetSnap] = useState<boolean>(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [redoStack, setRedoStack] = useState<ChartDrawing[][]>([])
  const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([])
  const [confirmClear, setConfirmClear] = useState(false)
  const [pendingTextAnchor, setPendingTextAnchor] = useState<{
    time: number
    price: number
    x: number
    y: number
    value: string
  } | null>(null)

  const [indicators, setIndicators] = useState<Record<IndicatorKey, boolean>>({
    ema9: false,
    ema21: false,
    ema50: false,
    vwap: false,
  })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [meta, setMeta] = useState<Pick<HistoryResponse, 'source' | 'clamped' | 'marketOpen'> | null>(
    null
  )
  const [quote, setQuote] = useState<AliceBlueQuote | null>(null)
  const [tickDir, setTickDir] = useState<'up' | 'down' | 'flat'>('flat')
  const [hover, setHover] = useState<{
    open: number
    high: number
    low: number
    close: number
    volume?: number
  } | null>(null)
  const [, setOverlayTick] = useState(0)
  const [draft, setDraft] = useState<{
    type: DrawingType
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState<
    Array<{ symbol: string; ref: string; name: string; exchange: string }>
  >([])
  const lastPriceRef = useRef(0)

  const scheduleOverlay = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      setOverlayTick((t) => t + 1)
    })
  }, [])

  // Sync indicator series whenever data or indicator toggles change
  const syncIndicators = useCallback(() => {
    const rows = dataRef.current
    const map = indicatorSeriesRef.current
    if (!rows.length) {
      ;(Object.keys(map) as IndicatorKey[]).forEach((k) => map[k]?.setData([]))
      return
    }
    ;(['ema9', 'ema21', 'ema50'] as const).forEach((key) => {
      const s = map[key]
      if (!s) return
      if (!indicators[key]) {
        s.setData([])
      } else {
        s.setData(computeEMA(rows, INDICATOR_META[key].period!))
      }
    })
    if (map.vwap) {
      map.vwap.setData(indicators.vwap ? computeVWAP(rows) : [])
    }
  }, [indicators])

  useEffect(() => {
    syncIndicators()
  }, [syncIndicators])

  // 1-second precision clock: updates candle countdown AND opens a new candle right at :00 boundary
  useEffect(() => {
    const tick = () => {
      const nowSec = Math.floor(Date.now() / 1000)
      setCandleCountdown(getCandleCountdown(timeframe, nowSec))

      // Roll open new bar immediately at candle boundary during market hours
      const series = candleRef.current
      const data = dataRef.current
      if (series && data.length > 0 && isMarketOpenIST() && MINUTES_MAP[timeframe]) {
        const nowBucket = toChartTime(bucketStart(timeframe, nowSec))
        const last = data[data.length - 1]
        if (nowBucket > last.time && last.close > 0) {
          const fresh = {
            time: nowBucket,
            open: last.close,
            high: last.close,
            low: last.close,
            close: last.close,
            volume: 0,
          }
          data.push(fresh)
          series.update({
            time: fresh.time as UTCTimestamp,
            open: fresh.open,
            high: fresh.high,
            low: fresh.low,
            close: fresh.close,
          })
          scheduleOverlay()
        }
      }
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timeframe, scheduleOverlay])

  useEffect(() => {
    setTimeframe(defaultTimeframe)
  }, [defaultTimeframe])
  useEffect(() => {
    setRange(defaultRange)
  }, [defaultRange])
  useEffect(() => {
    fitNextRef.current = true
    setSelectedId(null)
  }, [symbol])

  // ---------------------------------------------------------------- chart init
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0A0D16' },
        textColor: '#94A3B8',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: '#131A2B' }, horzLines: { color: '#131A2B' } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#475569', width: 1, style: 3, labelBackgroundColor: '#1E293B' },
        horzLine: { color: '#475569', width: 1, style: 3, labelBackgroundColor: '#1E293B' },
      },
      rightPriceScale: { borderColor: '#1A2234', scaleMargins: { top: 0.08, bottom: 0.18 } },
      timeScale: {
        borderColor: '#1A2234',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 7,
      },
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
    })

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#22C55E',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#22C55E',
      wickDownColor: '#EF4444',
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      lastValueVisible: false,
      priceLineVisible: false,
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })

    const indSeries: Partial<Record<IndicatorKey, ISeriesApi<'Line'>>> = {}
    ;(['ema9', 'ema21', 'ema50', 'vwap'] as IndicatorKey[]).forEach((k) => {
      indSeries[k] = chart.addSeries(LineSeries, {
        color: INDICATOR_META[k].color,
        lineWidth: k === 'vwap' ? 2 : 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
    })

    chartRef.current = chart
    candleRef.current = candles
    volumeRef.current = volume
    indicatorSeriesRef.current = indSeries

    const onRange = () => {
      if (restoringRef.current) return
      scheduleOverlay()
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)
    const onCross = (p: MouseEventParams) => {
      const d: any = p.seriesData.get(candles)
      const v: any = p.seriesData.get(volume)
      setHover(
        d && typeof d.open === 'number'
          ? {
              open: d.open,
              high: d.high,
              low: d.low,
              close: d.close,
              volume: typeof v?.value === 'number' ? v.value : undefined,
            }
          : null
      )
      scheduleOverlay()
    }
    chart.subscribeCrosshairMove(onCross)

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      chart.unsubscribeCrosshairMove(onCross)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      indicatorSeriesRef.current = {}
    }
  }, [scheduleOverlay])

  // ---------------------------------------------------------------- history
  const applyHistory = useCallback(
    (res: HistoryResponse) => {
      const rows: typeof dataRef.current = []
      let prev = -1
      for (const c of res.candles) {
        const t = toChartTime(c.time)
        if (t <= prev) continue
        prev = t
        rows.push({
          time: t,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        })
      }
      const chart = chartRef.current
      const series = candleRef.current
      const volumeSeries = volumeRef.current
      const old = dataRef.current

      const savedRange =
        chart && !fitNextRef.current ? chart.timeScale().getVisibleLogicalRange() : null
      const oldFirstTime = old.length ? old[0].time : null

      const incremental =
        old.length > 0 &&
        rows.length >= old.length &&
        rows[0].time === old[0].time &&
        rows[old.length - 1].time === old[old.length - 1].time

      restoringRef.current = true
      dataRef.current = rows

      if (incremental && series) {
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i]
          const p = old[i]
          if (
            p &&
            p.open === r.open &&
            p.high === r.high &&
            p.low === r.low &&
            p.close === r.close &&
            p.volume === r.volume
          )
            continue
          series.update({
            time: r.time as UTCTimestamp,
            open: r.open,
            high: r.high,
            low: r.low,
            close: r.close,
          })
          volumeSeries?.update({
            time: r.time as UTCTimestamp,
            value: r.volume,
            color: r.close >= r.open ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)',
          })
        }
      } else {
        series?.setData(
          rows.map((r) => ({
            time: r.time as UTCTimestamp,
            open: r.open,
            high: r.high,
            low: r.low,
            close: r.close,
          }))
        )
        const hasVolume = rows.some((r) => r.volume > 0)
        volumeSeries?.setData(
          hasVolume
            ? rows.map((r) => ({
                time: r.time as UTCTimestamp,
                value: r.volume,
                color: r.close >= r.open ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)',
              }))
            : []
        )
      }
      if (rows.length) lastPriceRef.current = rows[rows.length - 1].close
      syncIndicators()

      if (fitNextRef.current) {
        chart?.timeScale().fitContent()
        fitNextRef.current = false
      } else if (savedRange && !incremental) {
        const shift =
          oldFirstTime !== null && rows.length && rows[0].time !== oldFirstTime
            ? rows.findIndex((r) => r.time >= oldFirstTime)
            : 0
        const delta = shift > 0 ? shift : 0
        chart?.timeScale().setVisibleLogicalRange({
          from: savedRange.from + delta,
          to: savedRange.to + delta,
        })
      }
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          restoringRef.current = false
        })
      )
      scheduleOverlay()
    },
    [scheduleOverlay, syncIndicators]
  )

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
        applyHistory(res)
        setMeta({ source: res.source, clamped: res.clamped, marketOpen: res.marketOpen })
      })
      .catch((e: any) => {
        if (cancelled) return
        dataRef.current = []
        candleRef.current?.setData([])
        volumeRef.current?.setData([])
        setError(e?.message || 'Could not load market data')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [symbol, timeframe, range, reloadKey, applyHistory])

  // Fast 5-second background OHLCV history sync while market is open
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden || !isMarketOpenIST()) return
      marketDataService
        .getHistory(symbol, timeframe, range)
        .then((res) => applyHistory(res))
        .catch(() => undefined)
    }, 5000)
    return () => clearInterval(id)
  }, [symbol, timeframe, range, applyHistory])

  // ---------------------------------------------------------------- every-1-second live ticks
  useEffect(() => {
    let pulseTimer: ReturnType<typeof setTimeout> | null = null

    const unsubscribe = aliceBlueService.subscribeQuotes([symbol], (quotes, m) => {
      const q = quotes.find((x) => x.symbol === symbol)
      if (!q) return

      const nowIst = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
      setLastTickTime(nowIst)
      setTickPulse(true)
      if (pulseTimer) clearTimeout(pulseTimer)
      pulseTimer = setTimeout(() => setTickPulse(false), 380)

      if (lastPriceRef.current && q.ltp !== lastPriceRef.current) {
        setTickDir(q.ltp > lastPriceRef.current ? 'up' : 'down')
      }
      setQuote(q)

      const series = candleRef.current
      const data = dataRef.current
      if (!series || !data.length || (!m.marketOpen && !isMarketOpenIST())) return

      const nowBucket = toChartTime(bucketStart(timeframe, Math.floor(Date.now() / 1000)))
      const last = data[data.length - 1]
      // Guard against a bad tick (e.g. a stale/other-instrument price) blowing up the chart.
      // Stale quotes are already dropped in aliceBlueService; an index cannot really
      // move 3% between two ticks, so anything bigger is treated as bad data.
      const sane = !q.stale && q.ltp > 0 && last.close > 0 && Math.abs(q.ltp - last.close) / last.close < 0.03
      if (!sane) return
      lastPriceRef.current = q.ltp

      if (nowBucket > last.time) {
        const fresh = {
          time: nowBucket,
          open: last.close,
          high: Math.max(last.close, q.ltp),
          low: Math.min(last.close, q.ltp),
          close: q.ltp,
          volume: 0,
        }
        data.push(fresh)
        series.update({
          time: fresh.time as UTCTimestamp,
          open: fresh.open,
          high: fresh.high,
          low: fresh.low,
          close: fresh.close,
        })
      } else if (nowBucket === last.time) {
        last.high = Math.max(last.high, q.ltp)
        last.low = Math.min(last.low, q.ltp)
        last.close = q.ltp
        series.update({
          time: last.time as UTCTimestamp,
          open: last.open,
          high: last.high,
          low: last.low,
          close: last.close,
        })
      } else {
        return
      }
      syncIndicators()
      scheduleOverlay()
    })

    return () => {
      unsubscribe()
      if (pulseTimer) clearTimeout(pulseTimer)
    }
  }, [symbol, timeframe, scheduleOverlay, syncIndicators])

  // ---------------------------------------------------------------- keyboard shortcuts
  const pushCommit = useCallback(
    (next: ChartDrawing[], recordHistory = true) => {
      if (recordHistory) {
        setUndoStack((prev) => [...prev.slice(-29), drawings])
        setRedoStack([])
      }
      onDrawingsChange?.(next)
    },
    [drawings, onDrawingsChange]
  )

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return
    const prev = undoStack[undoStack.length - 1]
    setUndoStack((s) => s.slice(0, -1))
    setRedoStack((r) => [...r, drawings])
    onDrawingsChange?.(prev)
  }, [undoStack, drawings, onDrawingsChange])

  const handleRedo = useCallback(() => {
    if (!redoStack.length) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack((r) => r.slice(0, -1))
    setUndoStack((s) => [...s, drawings])
    onDrawingsChange?.(next)
  }, [redoStack, drawings, onDrawingsChange])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingTextAnchor) {
          setPendingTextAnchor(null)
          return
        }
        if (tool !== 'cursor') {
          setTool('cursor')
          setDraft(null)
          return
        }
        if (selectedId) {
          setSelectedId(null)
          return
        }
        if (fullscreen) setFullscreen(false)
      }

      if (!editable) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault()
        pushCommit(drawings.filter((d) => d.id !== selectedId))
        setSelectedId(null)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault()
        handleUndo()
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault()
        handleRedo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    editable,
    fullscreen,
    selectedId,
    tool,
    pendingTextAnchor,
    drawings,
    pushCommit,
    handleUndo,
    handleRedo,
  ])

  useEffect(() => {
    scheduleOverlay()
  }, [fullscreen, scheduleOverlay])

  // ---------------------------------------------------------------- symbol search
  useEffect(() => {
    if (!searchOpen || searchText.trim().length < 2) {
      setSearchResults([])
      return
    }
    const id = setTimeout(() => {
      aliceBlueService
        .searchSymbols(searchText.trim())
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
    }, 250)
    return () => clearTimeout(id)
  }, [searchText, searchOpen])

  // ---------------------------------------------------------------- coordinate helpers
  const barSeconds = BAR_SECONDS[timeframe] || 900

  const timeToLogical = (t: number): number | null => {
    const arr = dataRef.current
    if (!arr.length) return null
    let lo = 0
    let hi = arr.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (arr[mid].time < t) lo = mid + 1
      else hi = mid
    }
    if (lo < arr.length && arr[lo].time === t) return lo
    if (lo === 0) return (t - arr[0].time) / barSeconds
    if (lo === arr.length) return arr.length - 1 + (t - arr[arr.length - 1].time) / barSeconds
    return lo - 1 + (t - arr[lo - 1].time) / (arr[lo].time - arr[lo - 1].time)
  }

  const logicalToTime = (l: number): number | null => {
    const arr = dataRef.current
    if (!arr.length) return null
    if (l <= 0) return arr[0].time + l * barSeconds
    if (l >= arr.length - 1) return arr[arr.length - 1].time + (l - (arr.length - 1)) * barSeconds
    const lo = Math.floor(l)
    return arr[lo].time + (l - lo) * (arr[lo + 1].time - arr[lo].time)
  }

  const xFromUnix = (unix: number): number | null => {
    const chart = chartRef.current
    if (!chart) return null
    const l = timeToLogical(toChartTime(unix))
    if (l === null) return null
    const x = chart.timeScale().logicalToCoordinate(l as any)
    return x === null || x === undefined ? null : Number(x)
  }

  const yFromPrice = (p: number): number | null => {
    const y = candleRef.current?.priceToCoordinate(p)
    return y === null || y === undefined ? null : Number(y)
  }

  const pointFromClient = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  const toData = (x: number, y: number, applyMagnet = false) => {
    const chart = chartRef.current
    const series = candleRef.current
    if (!chart || !series) return null
    const l = chart.timeScale().coordinateToLogical(x)
    let price = series.coordinateToPrice(y)
    if (l === null || price === null) return null

    const arr = dataRef.current
    if (applyMagnet && magnetSnap && arr.length > 0) {
      const idx = Math.max(0, Math.min(arr.length - 1, Math.round(Number(l))))
      const bar = arr[idx]
      if (bar) {
        const candidates = [bar.high, bar.low, bar.open, bar.close]
        let bestP = Number(price)
        let bestDist = 20 // snap threshold in pixels
        for (const c of candidates) {
          const cy = yFromPrice(c)
          if (cy !== null && Math.abs(cy - y) < bestDist) {
            bestDist = Math.abs(cy - y)
            bestP = c
          }
        }
        price = bestP as any
      }
    }

    const t = logicalToTime(Number(l))
    if (t === null) return null
    return { time: fromChartTime(Math.round(t)), price: Number(price) }
  }

  // ---------------------------------------------------------------- unified pointer drag & draw (Desktop + Mobile Touch)
  const [dragState, setDragState] = useState<{
    id: string
    handle: string
    startX: number
    startY: number
    origDrawing: ChartDrawing
    baseList: ChartDrawing[]
  } | null>(null)

  const startDrag = (e: React.PointerEvent, d: ChartDrawing, handle: string) => {
    if (!editable || tool !== 'cursor') return
    e.stopPropagation()
    e.preventDefault()
    setSelectedId(d.id)
    const { x, y } = pointFromClient(e.clientX, e.clientY)
    setUndoStack((prev) => [...prev.slice(-29), drawings])
    setRedoStack([])
    setDragState({
      id: d.id,
      handle,
      startX: x,
      startY: y,
      origDrawing: { ...d },
      baseList: drawings,
    })
  }

  useEffect(() => {
    if (!dragState) return

    const handleWindowMove = (e: PointerEvent) => {
      if (!svgRef.current) return
      const rect = svgRef.current.getBoundingClientRect()
      const curX = e.clientX - rect.left
      const curY = e.clientY - rect.top

      const curData = toData(curX, curY, true)
      const startData = toData(dragState.startX, dragState.startY, false)
      if (!curData || !startData) return

      const dTime = curData.time - startData.time
      const dPrice = curData.price - startData.price
      const orig = dragState.origDrawing

      const updated = dragState.baseList.map((d) => {
        if (d.id !== dragState.id) return d

        if (dragState.handle === 'body' || dragState.handle === 'text') {
          return {
            ...d,
            time1: orig.time1 + dTime,
            price1: orig.price1 + dPrice,
            time2: orig.time2 + dTime,
            price2: orig.price2 + dPrice,
          }
        }
        if (dragState.handle === 'hline') {
          return {
            ...d,
            price1: orig.price1 + dPrice,
            price2: orig.price2 + dPrice,
          }
        }
        if (dragState.handle === 'p1') {
          return {
            ...d,
            time1: orig.time1 + dTime,
            price1: orig.price1 + dPrice,
          }
        }
        if (dragState.handle === 'p2') {
          return {
            ...d,
            time2: orig.time2 + dTime,
            price2: orig.price2 + dPrice,
          }
        }
        if (d.type === 'zone' || d.type === 'fib') {
          const isP1Higher = orig.price1 >= orig.price2
          const isP1Earlier = orig.time1 <= orig.time2

          let newTime1 = orig.time1
          let newPrice1 = orig.price1
          let newTime2 = orig.time2
          let newPrice2 = orig.price2

          if (dragState.handle === 'top' || dragState.handle === 'nw' || dragState.handle === 'ne') {
            if (isP1Higher) newPrice1 = orig.price1 + dPrice
            else newPrice2 = orig.price2 + dPrice
          }
          if (dragState.handle === 'bottom' || dragState.handle === 'sw' || dragState.handle === 'se') {
            if (isP1Higher) newPrice2 = orig.price2 + dPrice
            else newPrice1 = orig.price1 + dPrice
          }
          if (dragState.handle === 'left' || dragState.handle === 'nw' || dragState.handle === 'sw') {
            if (isP1Earlier) newTime1 = orig.time1 + dTime
            else newTime2 = orig.time2 + dTime
          }
          if (dragState.handle === 'right' || dragState.handle === 'ne' || dragState.handle === 'se') {
            if (isP1Earlier) newTime2 = orig.time2 + dTime
            else newTime1 = orig.time1 + dTime
          }

          return {
            ...d,
            time1: newTime1,
            price1: newPrice1,
            time2: newTime2,
            price2: newPrice2,
          }
        }

        return d
      })

      onDrawingsChange?.(updated)
    }

    const handleWindowUp = () => {
      setDragState(null)
    }

    window.addEventListener('pointermove', handleWindowMove)
    window.addEventListener('pointerup', handleWindowUp)
    return () => {
      window.removeEventListener('pointermove', handleWindowMove)
      window.removeEventListener('pointerup', handleWindowUp)
    }
  }, [dragState, onDrawingsChange])

  const selectTool = (nextTool: Tool) => {
    setTool(nextTool)
    if (nextTool !== 'cursor') {
      setActiveColor(defaultColorForTool(nextTool))
    }
  }

  const onSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!editable) return
    if (tool === 'cursor') {
      setSelectedId(null)
      return
    }
    e.preventDefault()
    const { x, y } = pointFromClient(e.clientX, e.clientY)

    if (tool === 'text') {
      const d = toData(x, y, true)
      if (d) {
        setPendingTextAnchor({ time: d.time, price: d.price, x, y, value: '' })
      }
      setTool('cursor')
      return
    }

    if (tool === 'hline') {
      const d = toData(x, y, true)
      if (d) {
        const id = `d_${Date.now()}`
        pushCommit([
          ...drawings,
          {
            id,
            type: 'hline',
            time1: d.time,
            price1: d.price,
            time2: d.time,
            price2: d.price,
            color: activeColor,
            lineStyle: 'dashed',
          },
        ])
        setSelectedId(id)
      }
      setTool('cursor')
      return
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    setDraft({ type: tool, x1: x, y1: y, x2: x, y2: y })
  }

  const onSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draft) return
    const { x, y } = pointFromClient(e.clientX, e.clientY)
    setDraft({ ...draft, x2: x, y2: y })
  }

  const onSvgPointerUp = () => {
    if (!draft) return
    const a = toData(draft.x1, draft.y1, true)
    const b = toData(draft.x2, draft.y2, true)
    if (a && b && (Math.abs(draft.x2 - draft.x1) > 4 || Math.abs(draft.y2 - draft.y1) > 4)) {
      const id = `d_${Date.now()}`
      pushCommit([
        ...drawings,
        {
          id,
          type: draft.type,
          time1: a.time,
          price1: a.price,
          time2: b.time,
          price2: b.price,
          color: activeColor,
          lineStyle: 'solid',
        },
      ])
      setSelectedId(id)
    }
    setDraft(null)
    setTool('cursor')
  }

  const commitPendingText = () => {
    if (!pendingTextAnchor) return
    const text = pendingTextAnchor.value.trim()
    if (text) {
      const id = `d_${Date.now()}`
      pushCommit([
        ...drawings,
        {
          id,
          type: 'text',
          time1: pendingTextAnchor.time,
          price1: pendingTextAnchor.price,
          time2: pendingTextAnchor.time,
          price2: pendingTextAnchor.price,
          text,
          color: activeColor,
        },
      ])
      setSelectedId(id)
    }
    setPendingTextAnchor(null)
  }

  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedId) || null,
    [drawings, selectedId]
  )

  const updateSelectedDrawing = (patch: Partial<ChartDrawing>) => {
    if (!selectedId) return
    pushCommit(drawings.map((d) => (d.id === selectedId ? { ...d, ...patch } : d)))
  }

  const duplicateSelectedDrawing = () => {
    if (!selectedDrawing) return
    const priceOffset = Math.max(5, Math.abs(selectedDrawing.price1) * 0.0012)
    const id = `d_${Date.now()}`
    pushCommit([
      ...drawings,
      {
        ...selectedDrawing,
        id,
        price1: selectedDrawing.price1 + priceOffset,
        price2: selectedDrawing.price2 + priceOffset,
      },
    ])
    setSelectedId(id)
  }

  const removeDrawing = (id: string) => {
    if (!editable) return
    pushCommit(drawings.filter((d) => d.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  // ---------------------------------------------------------------- derived
  const plotWidth = chartRef.current ? chartRef.current.timeScale().width() : 0
  const lastCandle = dataRef.current[dataRef.current.length - 1]
  const shown =
    hover ||
    (lastCandle
      ? {
          open: lastCandle.open,
          high: lastCandle.high,
          low: lastCandle.low,
          close: lastCandle.close,
          volume: lastCandle.volume,
        }
      : null)
  const liveLtp = quote?.ltp ?? lastCandle?.close
  const priceY = liveLtp !== undefined ? yFromPrice(liveLtp) : null
  const change = quote ? quote.change : 0
  const changePct = quote ? quote.changePercent : 0
  const isUp = change >= 0
  const marketOpenNow = isMarketOpenIST()
  const fromAlice = meta?.source === 'aliceblue'
  const invalidation = useMemo(() => {
    const n =
      typeof invalidationLevel === 'number'
        ? invalidationLevel
        : parseFloat(String(invalidationLevel ?? ''))
    return Number.isFinite(n) && n > 0 ? n : null
  }, [invalidationLevel])

  const zones: Array<{ z: ZoneDefinition | undefined; color: string; label: string }> = useMemo(() => {
    const list: Array<{ z: ZoneDefinition | undefined; color: string; label: string }> = []

    const bZones: ZoneDefinition[] = []
    if (bullishZones && bullishZones.length > 0) {
      bZones.push(...bullishZones.filter(validZone))
    } else if (validZone(bullishZone)) {
      bZones.push(bullishZone!)
    }
    bZones.forEach((z, i) => {
      list.push({
        z,
        color: '#22C55E',
        label: z.label || (bZones.length > 1 ? `Demand / Bullish Zone ${i + 1}` : 'Demand / Bullish Zone'),
      })
    })

    const beZones: ZoneDefinition[] = []
    if (bearishZones && bearishZones.length > 0) {
      beZones.push(...bearishZones.filter(validZone))
    } else if (validZone(bearishZone)) {
      beZones.push(bearishZone!)
    }
    beZones.forEach((z, i) => {
      list.push({
        z,
        color: '#EF4444',
        label: z.label || (beZones.length > 1 ? `Supply / Bearish Zone ${i + 1}` : 'Supply / Bearish Zone'),
      })
    })

    if (validZone(liquidityZone)) {
      list.push({
        z: liquidityZone,
        color: '#A855F7',
        label: liquidityZone!.label || 'Liquidity Zone',
      })
    }

    return list
  }, [bullishZone, bullishZones, bearishZone, bearishZones, liquidityZone])

  const toolBtn = (t: Tool, icon: React.ReactNode, title: string) => (
    <button
      key={t}
      type="button"
      title={title}
      onClick={() => selectTool(t)}
      className={`p-1.5 rounded-md transition-all ${
        tool === t
          ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
          : 'text-slate-400 hover:text-white hover:bg-[#1A2234]'
      }`}
    >
      {icon}
    </button>
  )

  const renderDrawing = (d: ChartDrawing, preview = false) => {
    const x1 = xFromUnix(d.time1)
    const y1 = yFromPrice(d.price1)
    const x2 = xFromUnix(d.time2)
    const y2 = yFromPrice(d.price2)
    const interactive = editable && !preview && tool === 'cursor'
    const isSelected = editable && !preview && selectedId === d.id
    const strokeColor = d.color || defaultColorForTool(d.type)
    const dash = d.lineStyle === 'dashed' ? '6 4' : undefined

    if (d.type === 'hline') {
      if (y1 === null) return null
      const hDash = d.lineStyle === 'solid' ? undefined : '6 4'
      const tag = d.label || d.text ? `${d.label || d.text} · ${fmtPrice(d.price1)}` : fmtPrice(d.price1)
      return (
        <g key={d.id}>
          <line
            x1={0}
            x2={plotWidth}
            y1={y1}
            y2={y1}
            stroke={strokeColor}
            strokeWidth={isSelected ? 2.4 : 1.6}
            strokeDasharray={hDash}
          />
          <line
            x1={0}
            x2={plotWidth}
            y1={y1}
            y2={y1}
            stroke="transparent"
            strokeWidth={16}
            style={
              interactive ? { pointerEvents: 'stroke', cursor: 'ns-resize' } : { pointerEvents: 'none' }
            }
            onPointerDown={(e) => startDrag(e, d, 'hline')}
            onDoubleClick={() => removeDrawing(d.id)}
          />
          <rect
            x={8}
            y={y1 - 17}
            width={Math.max(58, tag.length * 6.4 + 12)}
            height={15}
            rx={3}
            fill="#0B0F1A"
            fillOpacity={0.9}
            stroke={strokeColor}
            strokeOpacity={0.6}
            strokeWidth={1}
          />
          <text x={14} y={y1 - 6} fill={strokeColor} fontSize={10} fontWeight={700}>
            {tag}
          </text>
        </g>
      )
    }

    if (d.type === 'text') {
      if (x1 === null || y1 === null) return null
      const content = d.text || d.label || 'Note'
      return (
        <g
          key={d.id}
          style={interactive ? { pointerEvents: 'all', cursor: 'move' } : { pointerEvents: 'none' }}
          onPointerDown={(e) => startDrag(e, d, 'text')}
          onDoubleClick={() => removeDrawing(d.id)}
        >
          <rect
            x={x1 - 6}
            y={y1 - 16}
            width={Math.max(40, content.length * 6.8 + 14)}
            height={22}
            rx={5}
            fill="#0E1424"
            fillOpacity={0.92}
            stroke={strokeColor}
            strokeWidth={isSelected ? 2 : 1.2}
          />
          <text x={x1 + 1} y={y1 - 1} fill="#F1F5F9" fontSize={11} fontWeight={700}>
            {content}
          </text>
        </g>
      )
    }

    if (x1 === null || y1 === null || x2 === null || y2 === null) return null

    if (d.type === 'fib') {
      const minX = Math.min(x1, x2)
      const maxX = Math.max(x1, x2)
      const w = Math.max(36, maxX - minX)
      const pSpan = d.price2 - d.price1

      const y05 = yFromPrice(d.price1 + pSpan * 0.5)
      const y618 = yFromPrice(d.price1 + pSpan * 0.618)

      return (
        <g key={d.id}>
          {/* Shaded Golden Pocket (0.5 - 0.618) */}
          {y05 !== null && y618 !== null && (
            <rect
              x={minX}
              y={Math.min(y05, y618)}
              width={w}
              height={Math.max(2, Math.abs(y618 - y05))}
              fill="#EC4899"
              fillOpacity={0.12}
            />
          )}
          {/* Diagonal anchor guide */}
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={strokeColor}
            strokeOpacity={0.45}
            strokeWidth={1}
            strokeDasharray="4 4"
            style={interactive ? { pointerEvents: 'stroke', cursor: 'move' } : { pointerEvents: 'none' }}
            onPointerDown={(e) => startDrag(e, d, 'body')}
            onDoubleClick={() => removeDrawing(d.id)}
          />
          {FIB_LEVELS.map((lvl) => {
            const lp = d.price1 + pSpan * lvl.ratio
            const ly = yFromPrice(lp)
            if (ly === null) return null
            return (
              <g key={lvl.label}>
                <line
                  x1={minX}
                  x2={minX + w}
                  y1={ly}
                  y2={ly}
                  stroke={lvl.color}
                  strokeWidth={lvl.ratio === 0.618 || lvl.ratio === 0.5 ? 1.6 : 1.1}
                  strokeOpacity={0.9}
                />
                <text
                  x={minX + 4}
                  y={ly - 3}
                  fill={lvl.color}
                  fontSize={9.5}
                  fontWeight={700}
                >
                  {lvl.label} ({fmtPrice(lp)})
                </text>
              </g>
            )
          })}
          {interactive && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={5.5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'grab' }}
                onPointerDown={(e) => startDrag(e, d, 'p1')}
              />
              <circle
                cx={x2}
                cy={y2}
                r={5.5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'grab' }}
                onPointerDown={(e) => startDrag(e, d, 'p2')}
              />
            </>
          )}
        </g>
      )
    }

    if (d.type === 'zone') {
      const minX = Math.min(x1, x2)
      const maxX = Math.max(x1, x2)
      const minY = Math.min(y1, y2)
      const maxY = Math.max(y1, y2)
      const w = Math.max(4, maxX - minX)
      const h = Math.max(4, maxY - minY)
      const hiPrice = Math.max(d.price1, d.price2)
      const loPrice = Math.min(d.price1, d.price2)
      const zoneTitle = d.label || d.text || `${fmtPrice(loPrice)} – ${fmtPrice(hiPrice)}`

      return (
        <g key={d.id}>
          <rect
            x={minX}
            y={minY}
            width={w}
            height={h}
            fill={strokeColor}
            fillOpacity={isSelected ? 0.24 : 0.16}
            stroke={strokeColor}
            strokeWidth={isSelected ? 2.2 : 1.5}
            strokeDasharray={dash}
            style={interactive ? { pointerEvents: 'all', cursor: 'move' } : { pointerEvents: 'none' }}
            onPointerDown={(e) => startDrag(e, d, 'body')}
            onDoubleClick={() => removeDrawing(d.id)}
          />
          {w > 48 && h > 16 && (
            <text
              x={minX + 6}
              y={minY + 13}
              fill={strokeColor}
              fontSize={10}
              fontWeight={700}
              style={{ pointerEvents: 'none' }}
            >
              {zoneTitle}
            </text>
          )}

          {interactive && (isSelected || true) && (
            <>
              <circle
                cx={minX}
                cy={minY}
                r={5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'nwse-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'nw')}
              />
              <circle
                cx={maxX}
                cy={minY}
                r={5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'nesw-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'ne')}
              />
              <circle
                cx={minX}
                cy={maxY}
                r={5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'nesw-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'sw')}
              />
              <circle
                cx={maxX}
                cy={maxY}
                r={5}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ pointerEvents: 'all', cursor: 'nwse-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'se')}
              />
              <circle
                cx={(minX + maxX) / 2}
                cy={minY}
                r={4}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={1.5}
                style={{ pointerEvents: 'all', cursor: 'ns-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'top')}
              />
              <circle
                cx={(minX + maxX) / 2}
                cy={maxY}
                r={4}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={1.5}
                style={{ pointerEvents: 'all', cursor: 'ns-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'bottom')}
              />
              <circle
                cx={minX}
                cy={(minY + maxY) / 2}
                r={4}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={1.5}
                style={{ pointerEvents: 'all', cursor: 'ew-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'left')}
              />
              <circle
                cx={maxX}
                cy={(minY + maxY) / 2}
                r={4}
                fill={strokeColor}
                stroke="#FFFFFF"
                strokeWidth={1.5}
                style={{ pointerEvents: 'all', cursor: 'ew-resize' }}
                onPointerDown={(e) => startDrag(e, d, 'right')}
              />
            </>
          )}
        </g>
      )
    }

    // Trendline or Arrow
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const headLen = 11
    const arrowPts =
      d.type === 'arrow'
        ? `${x2},${y2} ${x2 - headLen * Math.cos(angle - Math.PI / 6)},${
            y2 - headLen * Math.sin(angle - Math.PI / 6)
          } ${x2 - headLen * Math.cos(angle + Math.PI / 6)},${
            y2 - headLen * Math.sin(angle + Math.PI / 6)
          }`
        : null

    return (
      <g key={d.id}>
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={strokeColor}
          strokeWidth={isSelected ? 3 : 2.3}
          strokeDasharray={dash}
        />
        {arrowPts && <polygon points={arrowPts} fill={strokeColor} />}
        {(d.label || d.text) && (
          <text
            x={(x1 + x2) / 2}
            y={(y1 + y2) / 2 - 7}
            textAnchor="middle"
            fill={strokeColor}
            fontSize={10}
            fontWeight={700}
            stroke="#0A0D16"
            strokeWidth={2.5}
            paintOrder="stroke"
          >
            {d.label || d.text}
          </text>
        )}
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke="transparent"
          strokeWidth={18}
          style={interactive ? { pointerEvents: 'stroke', cursor: 'move' } : { pointerEvents: 'none' }}
          onPointerDown={(e) => startDrag(e, d, 'body')}
          onDoubleClick={() => removeDrawing(d.id)}
        />
        {interactive && (
          <>
            <circle
              cx={x1}
              cy={y1}
              r={5.5}
              fill={strokeColor}
              stroke="#FFFFFF"
              strokeWidth={2}
              style={{ pointerEvents: 'all', cursor: 'grab' }}
              onPointerDown={(e) => startDrag(e, d, 'p1')}
            />
            <circle
              cx={x2}
              cy={y2}
              r={5.5}
              fill={strokeColor}
              stroke="#FFFFFF"
              strokeWidth={2}
              style={{ pointerEvents: 'all', cursor: 'grab' }}
              onPointerDown={(e) => startDrag(e, d, 'p2')}
            />
          </>
        )}
      </g>
    )
  }

  const draftAsDrawing = (): ChartDrawing | null => {
    if (!draft) return null
    const a = toData(draft.x1, draft.y1, true)
    const b = toData(draft.x2, draft.y2, true)
    if (!a || !b) return null
    return {
      id: 'draft',
      type: draft.type,
      time1: a.time,
      price1: a.price,
      time2: b.time,
      price2: b.price,
      color: activeColor,
    }
  }

  const changeView = (tf: Timeframe, r: RangeKey) => {
    setTimeframe(tf)
    setRange(r)
    onViewChange?.({ timeframe: tf, range: r })
  }

  const resetView = () => {
    restoringRef.current = true
    chartRef.current?.timeScale().fitContent()
    fitNextRef.current = false
    requestAnimationFrame(() => {
      restoringRef.current = false
    })
    scheduleOverlay()
  }

  const scrollToLatest = () => {
    chartRef.current?.timeScale().scrollToRealTime()
    scheduleOverlay()
  }

  return (
    <div
      ref={rootRef}
      className={`rounded-xl border border-[#1A2234] bg-[#0C1019] overflow-hidden flex flex-col select-none ${
        fullscreen ? 'fixed inset-0 z-50 rounded-none' : ''
      }`}
      style={{ height: fullscreen ? '100vh' : height }}
    >
      {/* Primary Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1A2234] bg-[#0E1424]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => allowSymbolChange && setSearchOpen((o) => !o)}
              className={`flex items-center gap-1.5 text-sm font-bold text-white ${
                allowSymbolChange ? 'hover:text-indigo-300' : 'cursor-default'
              }`}
            >
              {allowSymbolChange && <Search size={13} className="text-slate-400" />}
              {symbol}
              <span className="text-[10px] font-medium text-slate-500">
                {symbol === 'SENSEX' ? 'BSE' : 'NSE'}
              </span>
            </button>
            {searchOpen && allowSymbolChange && (
              <div className="absolute z-30 top-full left-0 mt-1 w-64 rounded-lg border border-[#1A2234] bg-[#0E1424] shadow-xl p-2 space-y-1">
                <input
                  autoFocus
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search index / stock (e.g. RELIANCE)"
                  className="w-full px-2 py-1.5 rounded bg-[#141B2E] border border-[#1A2234] text-xs text-white outline-none focus:border-indigo-500"
                />
                <div className="max-h-56 overflow-y-auto">
                  {(searchText.trim().length < 2
                    ? QUICK_SYMBOLS.map((s) => ({ symbol: s, ref: s, name: '', exchange: '' }))
                    : searchResults
                  ).map((r) => (
                    <button
                      type="button"
                      key={r.ref}
                      onClick={() => {
                        onSymbolChange?.(r.ref)
                        setSearchOpen(false)
                        setSearchText('')
                      }}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-slate-200 hover:bg-[#1A2234]"
                    >
                      <span className="font-semibold">{r.symbol}</span>
                      <span className="text-[10px] text-slate-500 truncate ml-2">
                        {r.name} {r.exchange}
                      </span>
                    </button>
                  ))}
                  {searchText.trim().length >= 2 && searchResults.length === 0 && (
                    <div className="px-2 py-2 text-[11px] text-slate-500">No matches</div>
                  )}
                </div>
              </div>
            )}
          </div>

          {liveLtp !== undefined && (
            <div className="flex items-baseline gap-2 font-mono">
              <span
                className={`text-base font-bold px-1.5 py-0.2 rounded transition-all duration-200 ${
                  tickPulse && tickDir === 'up'
                    ? 'text-emerald-200 bg-emerald-500/25 ring-1 ring-emerald-400/40'
                    : tickPulse && tickDir === 'down'
                    ? 'text-rose-200 bg-rose-500/25 ring-1 ring-rose-400/40'
                    : tickDir === 'up'
                    ? 'text-emerald-300 bg-emerald-500/10'
                    : tickDir === 'down'
                    ? 'text-rose-300 bg-rose-500/10'
                    : 'text-white'
                }`}
              >
                {fmtPrice(liveLtp)}
              </span>
              {quote && (
                <span className={`text-xs font-semibold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {isUp ? '+' : ''}
                  {fmtPrice(change)} ({isUp ? '+' : ''}
                  {changePct.toFixed(2)}%)
                </span>
              )}
            </div>
          )}

          <div
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
              fromAlice && marketOpenNow
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : fromAlice
                ? 'bg-sky-500/15 border-sky-500/30 text-sky-400'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
            }`}
          >
            {fromAlice ? (
              marketOpenNow ? (
                <span
                  className={`w-2 h-2 rounded-full bg-emerald-400 transition-transform ${
                    tickPulse ? 'scale-125' : 'scale-100'
                  }`}
                />
              ) : (
                <Wifi size={11} />
              )
            ) : (
              <WifiOff size={11} />
            )}
            <span>
              {fromAlice
                ? marketOpenNow
                  ? `LIVE 1s${lastTickTime ? ` · ${lastTickTime}` : ''}`
                  : 'Alice Blue · Closed'
                : meta
                ? 'Backup feed'
                : 'Connecting…'}
            </span>
          </div>

          {shown && (
            <div className="hidden xl:flex items-center gap-2 text-[11px] font-mono text-slate-400">
              <span>
                O <span className="text-white">{fmtPrice(shown.open)}</span>
              </span>
              <span>
                H <span className="text-emerald-400">{fmtPrice(shown.high)}</span>
              </span>
              <span>
                L <span className="text-rose-400">{fmtPrice(shown.low)}</span>
              </span>
              <span>
                C <span className="text-white">{fmtPrice(shown.close)}</span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Technical Overlays */}
          <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-lg bg-[#141B2E] border border-[#1A2234]">
            {(['ema9', 'ema21', 'ema50', 'vwap'] as IndicatorKey[]).map((k) => {
              const on = indicators[k]
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setIndicators((prev) => ({ ...prev, [k]: !prev[k] }))}
                  title={`Toggle ${INDICATOR_META[k].label}`}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 ${
                    on ? 'bg-[#1F2A44] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{
                      backgroundColor: INDICATOR_META[k].color,
                      opacity: on ? 1 : 0.45,
                    }}
                  />
                  {INDICATOR_META[k].label}
                </button>
              )
            })}
          </div>

          {/* Timeframe Selector */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#141B2E] border border-[#1A2234]">
            {TIMEFRAMES.map((tf) => (
              <button
                type="button"
                key={tf}
                onClick={() => changeView(tf, range)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                  timeframe === tf ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {candleCountdown && (
            <div
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#141B2E] border border-sky-500/30 text-sky-400 font-mono text-[11px] font-bold shadow-sm"
              title={`Candle close countdown (${timeframe})`}
            >
              <Clock size={11} className="text-sky-400 animate-pulse" />
              <span>{candleCountdown}</span>
            </div>
          )}

          {/* Range Selector */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#141B2E] border border-[#1A2234]">
            {RANGES.map((r) => (
              <button
                type="button"
                key={r}
                onClick={() => changeView(timeframe, r)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                  range === r ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={scrollToLatest}
            title="Jump to latest live candle"
            className="p-1.5 rounded text-slate-400 hover:text-emerald-300 hover:bg-[#1A2234]"
          >
            <ChevronsRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            title="Reload data"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Fit all candles"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            title="Fullscreen (Esc to exit)"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]"
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* Selected Drawing / Active Tool Inspector Bar (Admin Edit Mode) */}
      {editable && (selectedDrawing || tool !== 'cursor' || confirmClear) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[#1A2234] bg-[#11182B] text-xs">
          {confirmClear ? (
            <div className="flex items-center gap-2 text-rose-300">
              <span className="font-semibold">Remove all {drawings.length} drawings from this chart?</span>
              <button
                type="button"
                onClick={() => {
                  pushCommit([])
                  setSelectedId(null)
                  setConfirmClear(false)
                }}
                className="px-2.5 py-0.5 rounded bg-rose-600 text-white font-bold hover:bg-rose-500"
              >
                Yes, Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2.5 py-0.5 rounded bg-[#1A2234] text-slate-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : selectedDrawing ? (
            <div className="flex flex-wrap items-center gap-2.5 w-full justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  {selectedDrawing.type.toUpperCase()}
                </span>

                {/* Color Swatches */}
                <div className="flex items-center gap-1">
                  {DRAWING_COLORS.map((c) => {
                    const cur = selectedDrawing.color || defaultColorForTool(selectedDrawing.type)
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.name}
                        onClick={() => updateSelectedDrawing({ color: c.hex })}
                        className={`w-4 h-4 rounded-full transition-transform ${
                          cur === c.hex ? 'scale-125 ring-2 ring-white' : 'opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    )
                  })}
                </div>

                {/* Solid / Dashed toggle */}
                {selectedDrawing.type !== 'text' && selectedDrawing.type !== 'fib' && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedDrawing({
                        lineStyle: selectedDrawing.lineStyle === 'dashed' ? 'solid' : 'dashed',
                      })
                    }
                    className="px-2 py-0.5 rounded bg-[#1A2234] border border-[#293552] text-[10px] font-semibold text-slate-200 hover:text-white"
                  >
                    {selectedDrawing.lineStyle === 'dashed' ? 'Dashed' : 'Solid'}
                  </button>
                )}

                {/* Inline Label / Text Editor */}
                <input
                  type="text"
                  value={
                    selectedDrawing.type === 'text'
                      ? selectedDrawing.text || ''
                      : selectedDrawing.label || ''
                  }
                  onChange={(e) =>
                    selectedDrawing.type === 'text'
                      ? updateSelectedDrawing({ text: e.target.value })
                      : updateSelectedDrawing({ label: e.target.value })
                  }
                  placeholder={
                    selectedDrawing.type === 'text'
                      ? 'Edit annotation text...'
                      : 'Add label (e.g. Demand Zone / Breakout)...'
                  }
                  className="px-2 py-0.5 rounded bg-[#0C1019] border border-[#293552] text-xs text-white outline-none focus:border-indigo-500 w-48 sm:w-56"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={duplicateSelectedDrawing}
                  title="Duplicate drawing"
                  className="px-2 py-1 rounded bg-[#1A2234] text-slate-300 hover:text-white flex items-center gap-1 text-[11px]"
                >
                  <Copy size={12} /> Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => removeDrawing(selectedDrawing.id)}
                  title="Delete drawing (Del)"
                  className="px-2 py-1 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 flex items-center gap-1 text-[11px] font-semibold"
                >
                  <Trash2 size={12} /> Delete
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1 rounded text-slate-400 hover:text-white"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between w-full gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-indigo-300 font-semibold">
                  Drawing: <strong className="uppercase">{tool}</strong> — click &amp; drag on chart
                </span>
                <div className="flex items-center gap-1 ml-2">
                  {DRAWING_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      onClick={() => setActiveColor(c.hex)}
                      className={`w-4 h-4 rounded-full transition-transform ${
                        activeColor === c.hex ? 'scale-125 ring-2 ring-white' : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTool('cursor')
                  setDraft(null)
                }}
                className="px-2 py-0.5 rounded bg-[#1A2234] text-slate-300 hover:text-white text-[11px]"
              >
                Cancel (Esc)
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        {/* Professional Admin Left Drawing Toolbar */}
        {editable && (
          <div className="w-11 border-r border-[#1A2234] bg-[#0E1424] flex flex-col items-center py-2 gap-1 z-20 shrink-0 overflow-y-auto">
            {toolBtn('cursor', <Crosshair size={15} />, 'Select / Move / Resize')}
            {toolBtn('line', <Slash size={15} />, 'Trendline')}
            {toolBtn('arrow', <ArrowUpRight size={15} />, 'Price Path Arrow')}
            {toolBtn('hline', <Minus size={15} />, 'Horizontal Price Level')}
            {toolBtn('zone', <Square size={15} />, 'Supply / Demand Zone Box')}
            {toolBtn('fib', <GitCommitHorizontal size={15} />, 'Fibonacci Retracement')}
            {toolBtn('text', <Type size={15} />, 'Text Callout Note')}

            <div className="h-px w-5 bg-[#1A2234] my-1" />

            <button
              type="button"
              title={magnetSnap ? 'OHLC Magnet Snap: ON' : 'OHLC Magnet Snap: OFF'}
              onClick={() => setMagnetSnap((m) => !m)}
              className={`p-1.5 rounded-md transition-all ${
                magnetSnap
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white hover:bg-[#1A2234]'
              }`}
            >
              <Magnet size={15} />
            </button>

            <button
              type="button"
              title="Undo (Ctrl+Z)"
              disabled={!undoStack.length}
              onClick={handleUndo}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-[#1A2234] disabled:opacity-30"
            >
              <Undo2 size={15} />
            </button>

            <button
              type="button"
              title="Redo (Ctrl+Y)"
              disabled={!redoStack.length}
              onClick={handleRedo}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-[#1A2234] disabled:opacity-30"
            >
              <Redo2 size={15} />
            </button>

            <button
              type="button"
              title="Clear all drawings"
              disabled={!drawings.length}
              onClick={() => setConfirmClear(true)}
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-[#1A2234] disabled:opacity-30"
            >
              <Trash2 size={15} />
            </button>
          </div>
        )}

        <div
          className="flex-1 relative min-w-0"
          onWheel={scheduleOverlay}
          onPointerUp={scheduleOverlay}
        >
          <div ref={containerRef} className="absolute inset-0" />

          {/* Vector Overlay: Published Zones, Invalidation, Custom Drawings */}
          <svg
            ref={svgRef}
            className="absolute inset-0 w-full h-full z-10"
            style={{
              pointerEvents: editable && tool !== 'cursor' ? 'auto' : 'none',
              cursor: editable && tool !== 'cursor' ? 'crosshair' : 'default',
              touchAction: editable && tool !== 'cursor' ? 'none' : 'auto',
            }}
            onPointerDown={onSvgPointerDown}
            onPointerMove={onSvgPointerMove}
            onPointerUp={onSvgPointerUp}
          >
            {zones.map(({ z, color, label }, idx) => {
              if (!validZone(z)) return null
              const yA = yFromPrice(z!.from)
              const yB = yFromPrice(z!.to)
              if (yA === null || yB === null) return null
              const y = Math.min(yA, yB)
              const h = Math.max(2, Math.abs(yB - yA))
              return (
                <g key={`${label}_${idx}`}>
                  <rect
                    x={0}
                    y={y}
                    width={plotWidth}
                    height={h}
                    fill={color}
                    fillOpacity={0.13}
                    stroke={color}
                    strokeOpacity={0.55}
                    strokeWidth={1}
                  />
                  <text x={8} y={y + 13} fill={color} fontSize={10} fontWeight={700} opacity={0.95}>
                    {label} ({fmtPrice(z!.from)} – {fmtPrice(z!.to)})
                  </text>
                </g>
              )
            })}

            {invalidation !== null &&
              (() => {
                const y = yFromPrice(invalidation)
                if (y === null) return null
                return (
                  <g>
                    <line
                      x1={0}
                      x2={plotWidth}
                      y1={y}
                      y2={y}
                      stroke="#F59E0B"
                      strokeWidth={1.6}
                      strokeDasharray="7 5"
                    />
                    <text
                      x={plotWidth - 8}
                      y={y - 5}
                      textAnchor="end"
                      fill="#FBBF24"
                      fontSize={10}
                      fontWeight={700}
                    >
                      Invalidation {fmtPrice(invalidation, 0)}
                    </text>
                  </g>
                )
              })()}

            {drawings.map((d) => renderDrawing(d))}
            {(() => {
              const dd = draftAsDrawing()
              return dd ? renderDrawing(dd, true) : null
            })()}
          </svg>

          {/* Inline Text Callout Popover (replaces blocked window.prompt) */}
          {pendingTextAnchor && (
            <div
              className="absolute z-30 p-2 rounded-xl bg-[#0E1424] border border-indigo-500/50 shadow-2xl flex items-center gap-1.5"
              style={{
                left: Math.max(8, Math.min(pendingTextAnchor.x, (plotWidth || 320) - 230)),
                top: Math.max(8, pendingTextAnchor.y - 20),
              }}
            >
              <input
                autoFocus
                type="text"
                placeholder="Type chart note..."
                value={pendingTextAnchor.value}
                onChange={(e) =>
                  setPendingTextAnchor({ ...pendingTextAnchor, value: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitPendingText()
                  } else if (e.key === 'Escape') {
                    setPendingTextAnchor(null)
                  }
                }}
                className="px-2.5 py-1 rounded bg-[#141B2E] border border-[#293552] text-xs text-white outline-none focus:border-indigo-500 w-44"
              />
              <button
                type="button"
                onClick={commitPendingText}
                className="p-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-500"
              >
                <Check size={13} />
              </button>
              <button
                type="button"
                onClick={() => setPendingTextAnchor(null)}
                className="p-1.5 rounded bg-[#1A2234] text-slate-300 hover:text-white"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Price-axis TradingView-style live candle countdown tag */}
          {candleCountdown &&
            priceY !== null &&
            priceY > 12 &&
            priceY < (containerRef.current?.clientHeight ?? height) - 25 && (
              <div
                className="absolute z-20 pointer-events-none select-none font-mono text-[10px] font-bold tracking-tight text-slate-200 bg-[#141B2D]/95 border border-[#2B3B5E] rounded px-1.5 py-0.5 shadow-md text-center"
                style={{
                  right: 4,
                  top: Math.round(priceY + 12),
                  minWidth: 46,
                  lineHeight: '13px',
                }}
              >
                {candleCountdown}
              </div>
            )}

          {loading && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0A0D16]/70 pointer-events-none">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-[#141B2E] border border-[#1A2234] text-xs text-slate-300">
                <Loader2 size={14} className="animate-spin text-indigo-400" />
                Loading {symbol} {range} · {timeframe}…
              </div>
            </div>
          )}

          {error && !loading && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0A0D16]/90">
              <div className="max-w-md text-center space-y-3 p-5">
                <AlertTriangle className="mx-auto text-amber-400" size={30} />
                <p className="text-sm font-semibold text-white">Live market data is not available yet</p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {/not connected|session/i.test(error)
                    ? 'The Alice Blue feed is offline. This is fixed by the admin — no action needed from you.'
                    : error}
                </p>
                {editable ? (
                  <div className="flex flex-col items-center gap-2">
                    <a
                      href="/broker"
                      className="px-4 py-2 rounded-md bg-indigo-600 text-white text-xs font-bold hover:brightness-110"
                    >
                      Open Broker → Connect Alice Blue
                    </a>
                    <p className="text-[10px] text-slate-500">
                      Steps: register the VPS IP in Alice Blue → &ldquo;Login to Alice Blue&rdquo; → Connect.
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Charts will appear automatically once the admin connects the live feed.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="px-3 py-1.5 rounded-md bg-[#141B2E] border border-[#1A2234] text-slate-300 text-xs font-semibold hover:text-white"
                >
                  Try again
                </button>
              </div>
            </div>
          )}

          {!loading && !error && meta?.clamped && (
            <div className="absolute bottom-2 left-2 z-20 px-2 py-0.5 rounded bg-black/60 border border-slate-700/50 text-[9px] text-slate-400 pointer-events-none">
              Intraday history is limited for {timeframe}; showing the maximum available. Use D / W / M for longer ranges.
            </div>
          )}
          {!loading && !error && meta && !fromAlice && editable && (
            <div className="absolute top-2 left-2 z-20 px-2 py-1 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] text-amber-300 pointer-events-none">
              Alice Blue session inactive — go to Broker → generate today&apos;s session. Showing backup data.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
