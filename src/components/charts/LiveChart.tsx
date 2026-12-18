import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  CandlestickSeries,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type MouseEventParams,
} from 'lightweight-charts'
import {
  AlertTriangle,
  Clock,
  Crosshair,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Radio,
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
  '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1H': 3600, '4H': 14400, D: 86400, W: 604800, M: 2629800,
}

const MINUTES_MAP: Record<string, number> = {
  '1m': 1, '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1H': 60, '4H': 240,
}

/**
 * Calculates remaining candle time in reverse format (e.g. 5m starts 05:00 -> 04:59 -> ... -> 00:00).
 * When it hits 00:00 the candle ends and it restarts from the timeframe duration.
 */
export function getCandleCountdown(tf: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const mins = MINUTES_MAP[tf] || (tf === '1m' ? 1 : tf === '3m' ? 3 : tf === '5m' ? 5 : tf === '15m' ? 15 : tf === '30m' ? 30 : tf === '1H' ? 60 : tf === '4H' ? 240 : 0)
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
  height = 520,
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
  const dataRef = useRef<Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>>([])
  const fitNextRef = useRef(true)
  const restoringRef = useRef(false) // true while we programmatically restore the view
  const rafRef = useRef(0)

  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe)
  const [range, setRange] = useState<RangeKey>(defaultRange)
  const [candleCountdown, setCandleCountdown] = useState<string>(() => getCandleCountdown(defaultTimeframe))
  const [fullscreen, setFullscreen] = useState(false)
  const [tool, setTool] = useState<Tool>('cursor')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [meta, setMeta] = useState<Pick<HistoryResponse, 'source' | 'clamped' | 'marketOpen'> | null>(null)
  const [quote, setQuote] = useState<AliceBlueQuote | null>(null)
  const [tickDir, setTickDir] = useState<'up' | 'down' | 'flat'>('flat')
  const [hover, setHover] = useState<{ open: number; high: number; low: number; close: number } | null>(null)
  const [, setOverlayTick] = useState(0)
  const [draft, setDraft] = useState<{ type: DrawingType; x1: number; y1: number; x2: number; y2: number } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState<Array<{ symbol: string; ref: string; name: string; exchange: string }>>([])
  const lastPriceRef = useRef(0)

  // 1-second interval to update candle close countdown timer in reverse
  useEffect(() => {
    const tick = () => {
      setCandleCountdown(getCandleCountdown(timeframe))
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timeframe])

  // Admin pushed a new default view -> follow it
  useEffect(() => { setTimeframe(defaultTimeframe) }, [defaultTimeframe])
  useEffect(() => { setRange(defaultRange) }, [defaultRange])
  useEffect(() => { fitNextRef.current = true }, [symbol])

  const scheduleOverlay = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      setOverlayTick((t) => t + 1)
    })
  }, [])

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
        attributionLogo: false, // hide the library's branding badge
      },
      grid: { vertLines: { color: '#131A2B' }, horzLines: { color: '#131A2B' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#1A2234', scaleMargins: { top: 0.08, bottom: 0.18 } },
      timeScale: { borderColor: '#1A2234', timeVisible: true, secondsVisible: false, rightOffset: 6 },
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

    chartRef.current = chart
    candleRef.current = candles
    volumeRef.current = volume

    const onRange = () => {
      if (restoringRef.current) return
      scheduleOverlay()
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)
    const onCross = (p: MouseEventParams) => {
      const d: any = p.seriesData.get(candles)
      setHover(d && typeof d.open === 'number' ? { open: d.open, high: d.high, low: d.low, close: d.close } : null)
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
    }
  }, [scheduleOverlay])

  // ---------------------------------------------------------------- history
  /**
   * Merge a history payload into the chart.
   *
   * Refreshes must NOT call setData(): that resets the time scale and is what
   * used to yank the chart back to the right edge while the user was reading an
   * older part of the chart. Instead we only touch the bars that actually
   * changed (series.update), and fall back to setData() when the dataset is
   * structurally different (symbol / timeframe / range change).
   */
  const applyHistory = useCallback((res: HistoryResponse) => {
    const rows: typeof dataRef.current = []
    let prev = -1
    for (const c of res.candles) {
      const t = toChartTime(c.time)
      if (t <= prev) continue
      prev = t
      rows.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })
    }
    const chart = chartRef.current
    const series = candleRef.current
    const volumeSeries = volumeRef.current
    const old = dataRef.current

    // Remember where the user is looking BEFORE any write.
    const savedRange = chart && !fitNextRef.current ? chart.timeScale().getVisibleLogicalRange() : null
    const oldFirstTime = old.length ? old[0].time : null

    // A refresh is "incremental" when the existing bars are still a prefix of
    // the new payload (same start, only appended/updated bars). Then we can
    // update in place and the visible range is never touched.
    const incremental =
      old.length > 0 &&
      rows.length >= old.length &&
      rows[0].time === old[0].time &&
      rows[old.length - 1].time === old[old.length - 1].time

    restoringRef.current = true
    dataRef.current = rows

    if (incremental && series) {
      // Update only the bars that differ (usually just the last one or two).
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]
        const p = old[i]
        if (p && p.open === r.open && p.high === r.high && p.low === r.low && p.close === r.close && p.volume === r.volume) continue
        series.update({ time: r.time as UTCTimestamp, open: r.open, high: r.high, low: r.low, close: r.close })
        volumeSeries?.update({
          time: r.time as UTCTimestamp,
          value: r.volume,
          color: r.close >= r.open ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)',
        })
      }
    } else {
      series?.setData(rows.map((r) => ({ time: r.time as UTCTimestamp, open: r.open, high: r.high, low: r.low, close: r.close })))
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

    if (fitNextRef.current) {
      // First load / symbol or timeframe change -> show the default view
      chart?.timeScale().fitContent()
      fitNextRef.current = false
    } else if (savedRange && !incremental) {
      // When a full setData() occurs, restore the user's exact pan and zoom offset
      // so the chart NEVER recenters or snaps away from their desired position.
      const shift = oldFirstTime !== null && rows.length && rows[0].time !== oldFirstTime
        ? rows.findIndex((r) => r.time >= oldFirstTime)
        : 0
      const delta = shift > 0 ? shift : 0
      chart?.timeScale().setVisibleLogicalRange({ from: savedRange.from + delta, to: savedRange.to + delta })
    }
    // When incremental, series.update() already kept the user's exact visible range untouched.
    // lightweight-charts emits range-change events asynchronously, so keep the
    // suppression flag up for a couple of frames.
    requestAnimationFrame(() => requestAnimationFrame(() => { restoringRef.current = false }))
    scheduleOverlay()
  }, [scheduleOverlay])

  // Only a genuine view change (symbol / timeframe / range) should re-fit the
  // chart. A manual "reload" must keep the user's current position.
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
    return () => { cancelled = true }
  }, [symbol, timeframe, range, reloadKey, applyHistory])

  // Silent refresh while the market is open. Kept short so the newest candle
  // never lags the broker by more than a few seconds; the gateway caches for
  // ~8s, so this does not hammer Alice Blue.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden || !isMarketOpenIST()) return
      marketDataService
        .getHistory(symbol, timeframe, range)
        .then((res) => applyHistory(res))
        .catch(() => undefined)
    }, 15000)
    return () => clearInterval(id)
  }, [symbol, timeframe, range, applyHistory])

  // ---------------------------------------------------------------- live ticks
  useEffect(() => {
    const unsubscribe = aliceBlueService.subscribeQuotes([symbol], (quotes, m) => {
      // NEVER fall back to another symbol's quote - that would paint NIFTY's price
      // onto the SENSEX chart (and corrupt its candles).
      const q = quotes.find((x) => x.symbol === symbol)
      if (!q) return
      if (lastPriceRef.current && q.ltp !== lastPriceRef.current) setTickDir(q.ltp > lastPriceRef.current ? 'up' : 'down')
      setQuote(q)

      const series = candleRef.current
      const data = dataRef.current
      if (!series || !data.length || !m.marketOpen || !isMarketOpenIST()) return

      const nowBucket = toChartTime(bucketStart(timeframe, Math.floor(Date.now() / 1000)))
      const last = data[data.length - 1]
      // Guard against a bad tick (e.g. a stale/other-instrument price) blowing up the chart.
      // Stale quotes are already dropped in aliceBlueService; an index cannot really
      // move 3% between two ticks, so anything bigger is treated as bad data.
      const sane = !q.stale && q.ltp > 0 && last.close > 0 && Math.abs(q.ltp - last.close) / last.close < 0.03
      if (!sane) return
      lastPriceRef.current = q.ltp
      if (nowBucket > last.time) {
        const fresh = { time: nowBucket, open: last.close, high: Math.max(last.close, q.ltp), low: Math.min(last.close, q.ltp), close: q.ltp, volume: 0 }
        data.push(fresh)
        series.update({ time: fresh.time as UTCTimestamp, open: fresh.open, high: fresh.high, low: fresh.low, close: fresh.close })
      } else if (nowBucket === last.time) {
        last.high = Math.max(last.high, q.ltp)
        last.low = Math.min(last.low, q.ltp)
        last.close = q.ltp
        series.update({ time: last.time as UTCTimestamp, open: last.open, high: last.high, low: last.low, close: last.close })
      } else {
        // History is ahead of the live bucket (stale/odd broker timestamps).
        // Updating with an older time throws inside lightweight-charts and would
        // silently kill the whole tick stream - so skip the candle write instead.
        return
      }
      // Never force scrollToRealTime() on quote ticks: series.update() already
      // repaints the latest candle in place without changing the user's desired
      // pan/offset.
      scheduleOverlay()
    })
    return unsubscribe
  }, [symbol, timeframe, scheduleOverlay])

  // ---------------------------------------------------------------- fullscreen
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFullscreen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])
  useEffect(() => { scheduleOverlay() }, [fullscreen, scheduleOverlay])

  // ---------------------------------------------------------------- symbol search
  useEffect(() => {
    if (!searchOpen || searchText.trim().length < 2) { setSearchResults([]); return }
    const id = setTimeout(() => {
      aliceBlueService.searchSymbols(searchText.trim()).then(setSearchResults).catch(() => setSearchResults([]))
    }, 250)
    return () => clearTimeout(id)
  }, [searchText, searchOpen])

  // ---------------------------------------------------------------- coordinate helpers
  const barSeconds = BAR_SECONDS[timeframe] || 900

  const timeToLogical = (t: number): number | null => {
    const arr = dataRef.current
    if (!arr.length) return null
    let lo = 0, hi = arr.length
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
  const pointFromEvent = (e: React.MouseEvent) => {
    const rect = svgRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const toData = (x: number, y: number) => {
    const chart = chartRef.current
    const series = candleRef.current
    if (!chart || !series) return null
    const l = chart.timeScale().coordinateToLogical(x)
    const price = series.coordinateToPrice(y)
    if (l === null || price === null) return null
    const t = logicalToTime(Number(l))
    if (t === null) return null
    return { time: fromChartTime(Math.round(t)), price: Number(price) }
  }

  // ---------------------------------------------------------------- drawing (admin)
  const commit = (next: ChartDrawing[]) => onDrawingsChange?.(next)

  const [dragState, setDragState] = useState<{
    id: string
    handle: string
    startX: number
    startY: number
    origDrawing: ChartDrawing
  } | null>(null)

  const startDrag = (e: React.MouseEvent, d: ChartDrawing, handle: string) => {
    if (!editable || tool !== 'cursor') return
    e.stopPropagation()
    e.preventDefault()
    const { x, y } = pointFromEvent(e)
    setDragState({
      id: d.id,
      handle,
      startX: x,
      startY: y,
      origDrawing: { ...d },
    })
  }

  useEffect(() => {
    if (!dragState) return

    const handleWindowMove = (e: MouseEvent) => {
      if (!svgRef.current) return
      const rect = svgRef.current.getBoundingClientRect()
      const curX = e.clientX - rect.left
      const curY = e.clientY - rect.top

      const curData = toData(curX, curY)
      const startData = toData(dragState.startX, dragState.startY)
      if (!curData || !startData) return

      const dTime = curData.time - startData.time
      const dPrice = curData.price - startData.price
      const orig = dragState.origDrawing

      const updated = drawings.map((d) => {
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
        // Zone handles
        if (d.type === 'zone') {
          const isP1Higher = orig.price1 >= orig.price2
          const isP1Earlier = orig.time1 <= orig.time2

          let newTime1 = orig.time1
          let newPrice1 = orig.price1
          let newTime2 = orig.time2
          let newPrice2 = orig.price2

          // Price bounds
          if (dragState.handle === 'top' || dragState.handle === 'nw' || dragState.handle === 'ne') {
            if (isP1Higher) newPrice1 = orig.price1 + dPrice
            else newPrice2 = orig.price2 + dPrice
          }
          if (dragState.handle === 'bottom' || dragState.handle === 'sw' || dragState.handle === 'se') {
            if (isP1Higher) newPrice2 = orig.price2 + dPrice
            else newPrice1 = orig.price1 + dPrice
          }

          // Time bounds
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

      commit(updated)
    }

    const handleWindowUp = () => {
      setDragState(null)
    }

    window.addEventListener('mousemove', handleWindowMove)
    window.addEventListener('mouseup', handleWindowUp)
    return () => {
      window.removeEventListener('mousemove', handleWindowMove)
      window.removeEventListener('mouseup', handleWindowUp)
    }
  }, [dragState, drawings])

  const onSvgDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editable || tool === 'cursor') return
    const { x, y } = pointFromEvent(e)
    if (tool === 'text') {
      const text = window.prompt('Annotation text (visible to all users):')
      const d = toData(x, y)
      if (text && d) commit([...drawings, { id: `d_${Date.now()}`, type: 'text', time1: d.time, price1: d.price, time2: d.time, price2: d.price, text }])
      setTool('cursor')
      return
    }
    if (tool === 'hline') {
      const d = toData(x, y)
      if (d) commit([...drawings, { id: `d_${Date.now()}`, type: 'hline', time1: d.time, price1: d.price, time2: d.time, price2: d.price }])
      setTool('cursor')
      return
    }
    setDraft({ type: tool, x1: x, y1: y, x2: x, y2: y })
  }
  const onSvgMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!draft) return
    const { x, y } = pointFromEvent(e)
    setDraft({ ...draft, x2: x, y2: y })
  }
  const onSvgUp = () => {
    if (!draft) return
    const a = toData(draft.x1, draft.y1)
    const b = toData(draft.x2, draft.y2)
    if (a && b && (Math.abs(draft.x2 - draft.x1) > 3 || Math.abs(draft.y2 - draft.y1) > 3)) {
      commit([...drawings, { id: `d_${Date.now()}`, type: draft.type, time1: a.time, price1: a.price, time2: b.time, price2: b.price }])
    }
    setDraft(null)
    setTool('cursor')
  }
  const removeDrawing = (id: string) => editable && commit(drawings.filter((d) => d.id !== id))

  // ---------------------------------------------------------------- derived
  const plotWidth = chartRef.current ? chartRef.current.timeScale().width() : 0
  const lastCandle = dataRef.current[dataRef.current.length - 1]
  const shown = hover || (lastCandle ? { open: lastCandle.open, high: lastCandle.high, low: lastCandle.low, close: lastCandle.close } : null)
  const liveLtp = quote?.ltp ?? lastCandle?.close
  const priceY = liveLtp !== undefined ? yFromPrice(liveLtp) : null
  const change = quote ? quote.change : 0
  const changePct = quote ? quote.changePercent : 0
  const isUp = change >= 0
  const marketOpenNow = isMarketOpenIST()
  const fromAlice = meta?.source === 'aliceblue'
  const invalidation = useMemo(() => {
    const n = typeof invalidationLevel === 'number' ? invalidationLevel : parseFloat(String(invalidationLevel ?? ''))
    return Number.isFinite(n) && n > 0 ? n : null
  }, [invalidationLevel])

  const zones: Array<{ z: ZoneDefinition | undefined; color: string; label: string }> = useMemo(() => {
    const list: Array<{ z: ZoneDefinition | undefined; color: string; label: string }> = []
    
    // Bullish zones (supports up to 3 or any array)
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
        label: bZones.length > 1 ? `Bullish Zone ${i + 1}` : 'Bullish zone',
      })
    })

    // Bearish zones (supports up to 3 or any array)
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
        label: beZones.length > 1 ? `Bearish Zone ${i + 1}` : 'Bearish zone',
      })
    })

    // Liquidity zone
    if (validZone(liquidityZone)) {
      list.push({ z: liquidityZone, color: '#A855F7', label: 'Liquidity zone' })
    }

    return list
  }, [bullishZone, bullishZones, bearishZone, bearishZones, liquidityZone])

  const toolBtn = (t: Tool, icon: React.ReactNode, title: string) => (
    <button
      key={t}
      title={title}
      onClick={() => setTool(t)}
      className={`p-1.5 rounded transition-all ${tool === t ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white hover:bg-[#1A2234]'}`}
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

    if (d.type === 'hline') {
      if (y1 === null) return null
      return (
        <g key={d.id}>
          <line x1={0} x2={plotWidth} y1={y1} y2={y1} stroke="#38BDF8" strokeWidth={1.5} strokeDasharray="6 4" />
          <line
            x1={0}
            x2={plotWidth}
            y1={y1}
            y2={y1}
            stroke="transparent"
            strokeWidth={14}
            style={interactive ? { pointerEvents: 'stroke', cursor: 'ns-resize' } : { pointerEvents: 'none' }}
            onMouseDown={(e) => startDrag(e, d, 'hline')}
            onDoubleClick={() => removeDrawing(d.id)}
          >
            <title>{editable ? 'Drag to move level · Double-click to delete' : `Level ${fmtPrice(d.price1)}`}</title>
          </line>
          <text x={6} y={y1 - 4} fill="#7DD3FC" fontSize={11} fontWeight={700}>{fmtPrice(d.price1)}</text>
        </g>
      )
    }

    if (d.type === 'text') {
      if (x1 === null || y1 === null) return null
      return (
        <text
          key={d.id}
          x={x1}
          y={y1}
          fill="#E2E8F0"
          fontSize={12}
          fontWeight={700}
          stroke="#0A0D16"
          strokeWidth={3}
          paintOrder="stroke"
          style={interactive ? { pointerEvents: 'all', cursor: 'move' } : { pointerEvents: 'none' }}
          onMouseDown={(e) => startDrag(e, d, 'text')}
          onDoubleClick={() => removeDrawing(d.id)}
        >
          {d.text}
        </text>
      )
    }

    if (x1 === null || y1 === null || x2 === null || y2 === null) return null

    if (d.type === 'zone') {
      const minX = Math.min(x1, x2)
      const maxX = Math.max(x1, x2)
      const minY = Math.min(y1, y2)
      const maxY = Math.max(y1, y2)
      const w = Math.max(4, maxX - minX)
      const h = Math.max(4, maxY - minY)

      return (
        <g key={d.id}>
          {/* Main rectangle body */}
          <rect
            x={minX}
            y={minY}
            width={w}
            height={h}
            fill="#3B82F6"
            fillOpacity={0.18}
            stroke="#3B82F6"
            strokeWidth={1.5}
            style={interactive ? { pointerEvents: 'all', cursor: 'move' } : { pointerEvents: 'none' }}
            onMouseDown={(e) => startDrag(e, d, 'body')}
            onDoubleClick={() => removeDrawing(d.id)}
          >
            <title>{editable ? 'Drag to move zone · Double-click to delete' : 'Zone'}</title>
          </rect>

          {/* Interactive resize handles when admin cursor is active */}
          {interactive && (
            <>
              {/* Corner handles */}
              <circle cx={minX} cy={minY} r={5} fill="#3B82F6" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'nwse-resize' }} onMouseDown={(e) => startDrag(e, d, 'nw')} />
              <circle cx={maxX} cy={minY} r={5} fill="#3B82F6" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'nesw-resize' }} onMouseDown={(e) => startDrag(e, d, 'ne')} />
              <circle cx={minX} cy={maxY} r={5} fill="#3B82F6" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'nesw-resize' }} onMouseDown={(e) => startDrag(e, d, 'sw')} />
              <circle cx={maxX} cy={maxY} r={5} fill="#3B82F6" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'nwse-resize' }} onMouseDown={(e) => startDrag(e, d, 'se')} />
              {/* Edge handles */}
              <circle cx={(minX + maxX) / 2} cy={minY} r={4} fill="#60A5FA" stroke="#FFFFFF" strokeWidth={1.5} style={{ pointerEvents: 'all', cursor: 'ns-resize' }} onMouseDown={(e) => startDrag(e, d, 'top')} />
              <circle cx={(minX + maxX) / 2} cy={maxY} r={4} fill="#60A5FA" stroke="#FFFFFF" strokeWidth={1.5} style={{ pointerEvents: 'all', cursor: 'ns-resize' }} onMouseDown={(e) => startDrag(e, d, 'bottom')} />
              <circle cx={minX} cy={(minY + maxY) / 2} r={4} fill="#60A5FA" stroke="#FFFFFF" strokeWidth={1.5} style={{ pointerEvents: 'all', cursor: 'ew-resize' }} onMouseDown={(e) => startDrag(e, d, 'left')} />
              <circle cx={maxX} cy={(minY + maxY) / 2} r={4} fill="#60A5FA" stroke="#FFFFFF" strokeWidth={1.5} style={{ pointerEvents: 'all', cursor: 'ew-resize' }} onMouseDown={(e) => startDrag(e, d, 'right')} />
            </>
          )}
        </g>
      )
    }

    // Trendline (line)
    return (
      <g key={d.id}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#818CF8" strokeWidth={2.5} />
        {/* Invisible wider stroke for easy body drag */}
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke="transparent"
          strokeWidth={16}
          style={interactive ? { pointerEvents: 'stroke', cursor: 'move' } : { pointerEvents: 'none' }}
          onMouseDown={(e) => startDrag(e, d, 'body')}
          onDoubleClick={() => removeDrawing(d.id)}
        >
          <title>{editable ? 'Drag line to move · Drag endpoints to resize · Double-click to delete' : 'Trendline'}</title>
        </line>

        {/* Endpoint drag handles */}
        {interactive && (
          <>
            <circle cx={x1} cy={y1} r={5.5} fill="#818CF8" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'grab' }} onMouseDown={(e) => startDrag(e, d, 'p1')}>
              <title>Drag endpoint 1</title>
            </circle>
            <circle cx={x2} cy={y2} r={5.5} fill="#818CF8" stroke="#FFFFFF" strokeWidth={2} style={{ pointerEvents: 'all', cursor: 'grab' }} onMouseDown={(e) => startDrag(e, d, 'p2')}>
              <title>Drag endpoint 2</title>
            </circle>
          </>
        )}
      </g>
    )
  }

  const draftAsDrawing = (): ChartDrawing | null => {
    if (!draft) return null
    const a = toData(draft.x1, draft.y1)
    const b = toData(draft.x2, draft.y2)
    if (!a || !b) return null
    return { id: 'draft', type: draft.type, time1: a.time, price1: a.price, time2: b.time, price2: b.price }
  }

  const changeView = (tf: Timeframe, r: RangeKey) => {
    setTimeframe(tf)
    setRange(r)
    onViewChange?.({ timeframe: tf, range: r })
  }

  /** Snap the chart back to the default view (fit all candles). */
  const resetView = () => {
    restoringRef.current = true
    chartRef.current?.timeScale().fitContent()
    fitNextRef.current = false
    requestAnimationFrame(() => { restoringRef.current = false })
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
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1A2234] bg-[#0E1424]">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="relative">
            <button
              onClick={() => allowSymbolChange && setSearchOpen((o) => !o)}
              className={`flex items-center gap-1.5 text-sm font-bold text-white ${allowSymbolChange ? 'hover:text-indigo-300' : 'cursor-default'}`}
            >
              {allowSymbolChange && <Search size={13} className="text-slate-400" />}
              {symbol}
              <span className="text-[10px] font-medium text-slate-500">{symbol === 'SENSEX' ? 'BSE' : 'NSE'}</span>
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
                  {(searchText.trim().length < 2 ? QUICK_SYMBOLS.map((s) => ({ symbol: s, ref: s, name: '', exchange: '' })) : searchResults).map((r) => (
                    <button
                      key={r.ref}
                      onClick={() => { onSymbolChange?.(r.ref); setSearchOpen(false); setSearchText('') }}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-slate-200 hover:bg-[#1A2234]"
                    >
                      <span className="font-semibold">{r.symbol}</span>
                      <span className="text-[10px] text-slate-500 truncate ml-2">{r.name} {r.exchange}</span>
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
              <span className={`text-base font-bold px-1 rounded transition-colors ${
                tickDir === 'up' ? 'text-emerald-300 bg-emerald-500/10' : tickDir === 'down' ? 'text-rose-300 bg-rose-500/10' : 'text-white'
              }`}>{fmtPrice(liveLtp)}</span>
              {quote && (
                <span className={`text-xs font-semibold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {isUp ? '+' : ''}{fmtPrice(change)} ({isUp ? '+' : ''}{changePct.toFixed(2)}%)
                </span>
              )}
            </div>
          )}

          <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
            fromAlice && marketOpenNow
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
              : fromAlice
              ? 'bg-sky-500/15 border-sky-500/30 text-sky-400'
              : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
          }`}>
            {fromAlice ? (marketOpenNow ? <Radio size={11} className="animate-pulse" /> : <Wifi size={11} />) : <WifiOff size={11} />}
            <span>
              {fromAlice
                ? marketOpenNow ? 'Alice Blue · LIVE' : 'Alice Blue · Market closed'
                : meta ? 'Backup feed (Alice Blue offline)' : 'Connecting…'}
            </span>
          </div>

          {shown && (
            <div className="hidden xl:flex items-center gap-2.5 text-[11px] font-mono text-slate-400">
              <span>O <span className="text-white">{fmtPrice(shown.open)}</span></span>
              <span>H <span className="text-emerald-400">{fmtPrice(shown.high)}</span></span>
              <span>L <span className="text-rose-400">{fmtPrice(shown.low)}</span></span>
              <span>C <span className="text-white">{fmtPrice(shown.close)}</span></span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#141B2E] border border-[#1A2234]">
            {TIMEFRAMES.map((tf) => (
              <button key={tf} onClick={() => changeView(tf, range)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${timeframe === tf ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>
                {tf}
              </button>
            ))}
          </div>
          {candleCountdown && (
            <div
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#141B2E] border border-sky-500/30 text-sky-400 font-mono text-[11px] font-bold shadow-sm"
              title={`Candle close countdown for ${timeframe} (starts reverse from ${timeframe} to 00:00)`}
            >
              <Clock size={11} className="text-sky-400 animate-pulse" />
              <span>{candleCountdown}</span>
            </div>
          )}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#141B2E] border border-[#1A2234]">
            {RANGES.map((r) => (
              <button key={r} onClick={() => changeView(timeframe, r)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${range === r ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}>
                {r}
              </button>
            ))}
          </div>
          <button onClick={() => setReloadKey((k) => k + 1)} title="Reload data" className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          <button onClick={resetView} title="Reset chart to default view" className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]">
            <RotateCcw size={13} />
          </button>
          <button onClick={() => setFullscreen((f) => !f)} title="Fullscreen (Esc to exit)" className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234]">
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 relative">
        {/* Admin-only drawing toolbar */}
        {editable && (
          <div className="w-10 border-r border-[#1A2234] bg-[#0E1424] flex flex-col items-center py-2 gap-1.5 z-20 shrink-0">
            {toolBtn('cursor', <Crosshair size={15} />, 'Cursor (double-click a drawing to delete)')}
            {toolBtn('line', <Slash size={15} />, 'Trendline')}
            {toolBtn('hline', <Minus size={15} />, 'Horizontal level')}
            {toolBtn('zone', <Square size={15} />, 'Zone box')}
            {toolBtn('text', <Type size={15} />, 'Text note')}
            <div className="h-px w-5 bg-[#1A2234] my-1" />
            <button title="Undo last drawing" disabled={!drawings.length} onClick={() => commit(drawings.slice(0, -1))}
              className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1A2234] disabled:opacity-30">
              <Undo2 size={15} />
            </button>
            <button title="Clear all drawings" disabled={!drawings.length}
              onClick={() => window.confirm('Remove all drawings?') && commit([])}
              className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-[#1A2234] disabled:opacity-30">
              <Trash2 size={15} />
            </button>
          </div>
        )}

        <div className="flex-1 relative min-w-0" onWheel={scheduleOverlay} onMouseUp={scheduleOverlay}>
          <div ref={containerRef} className="absolute inset-0" />

          {/* Overlay: zones, invalidation, drawings */}
          <svg
            ref={svgRef}
            className="absolute inset-0 w-full h-full z-10"
            style={{ pointerEvents: editable && tool !== 'cursor' ? 'auto' : 'none', cursor: editable && tool !== 'cursor' ? 'crosshair' : 'default' }}
            onMouseDown={onSvgDown}
            onMouseMove={onSvgMove}
            onMouseUp={onSvgUp}
            onMouseLeave={onSvgUp}
          >
            {zones.map(({ z, color, label }) => {
              if (!validZone(z)) return null
              const yA = yFromPrice(z!.from)
              const yB = yFromPrice(z!.to)
              if (yA === null || yB === null) return null
              const y = Math.min(yA, yB)
              const h = Math.max(2, Math.abs(yB - yA))
              return (
                <g key={label}>
                  <rect x={0} y={y} width={plotWidth} height={h} fill={color} fillOpacity={0.13} stroke={color} strokeOpacity={0.55} strokeWidth={1} />
                  <text x={8} y={y + 12} fill={color} fontSize={10} fontWeight={700} opacity={0.95}>
                    {label} {z!.from}–{z!.to}
                  </text>
                </g>
              )
            })}
            {invalidation !== null && (() => {
              const y = yFromPrice(invalidation)
              if (y === null) return null
              return (
                <g>
                  <line x1={0} x2={plotWidth} y1={y} y2={y} stroke="#F59E0B" strokeWidth={1.5} strokeDasharray="7 5" />
                  <text x={plotWidth - 8} y={y - 4} textAnchor="end" fill="#FBBF24" fontSize={10} fontWeight={700}>
                    Invalidation {fmtPrice(invalidation, 0)}
                  </text>
                </g>
              )
            })()}
            {drawings.map((d) => renderDrawing(d))}
            {(() => { const dd = draftAsDrawing(); return dd ? renderDrawing(dd, true) : null })()}
          </svg>

          {/* Price scale candle countdown (underneath current LTP label, TradingView-style) */}
          {candleCountdown && priceY !== null && priceY > 12 && priceY < (containerRef.current?.clientHeight ?? height) - 25 && (
            <div
              className="absolute z-20 pointer-events-none select-none font-mono text-[10px] font-bold tracking-tight text-slate-200 bg-[#141B2D]/95 border border-[#2B3B5E] rounded px-1.5 py-0.5 shadow-md text-center"
              style={{
                right: 4,
                top: Math.round(priceY + 12),
                minWidth: 46,
                lineHeight: '13px',
              }}
              title={`Candle close countdown (${timeframe})`}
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
                    <a href="/broker" className="px-4 py-2 rounded-md bg-indigo-600 text-white text-xs font-bold hover:brightness-110">
                      Open Broker → Connect Alice Blue
                    </a>
                    <p className="text-[10px] text-slate-500">
                      Steps: register the VPS IP in Alice Blue → "Login to Alice Blue" → paste the redirect URL → Connect.
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Charts will appear automatically once the admin connects the live feed.
                  </p>
                )}
                <button onClick={() => setReloadKey((k) => k + 1)} className="px-3 py-1.5 rounded-md bg-[#141B2E] border border-[#1A2234] text-slate-300 text-xs font-semibold hover:text-white">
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
              Alice Blue session inactive — go to Broker → generate today's session. Showing backup data.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
