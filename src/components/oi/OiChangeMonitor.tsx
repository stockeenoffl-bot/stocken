import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import { aliceBlueService, type OiChangeRow, type OiMarket, type OiMeta, type OptionChainRow } from '@/services/aliceBlueService'
import { useAuth } from '@/contexts/AuthContext'
import { lakh, oiReading } from '@/hooks/useOiNow'
import { fmtPrice, isMarketOpenIST } from '@/lib/candles'

/**
 * OI change monitor: for the selected strikes of one expiry, per 5/15/30/60-minute
 * candle, the change in Call / Put OI since the previous day's close (or the day's
 * first candle). Built on the server from real Alice Blue option-chain snapshots
 * recorded every 5 minutes.
 */

const NAMES: { key: OiMarket; label: string; page: string }[] = [
  { key: 'NIFTY50', label: 'NIFTY', page: 'NIFTY' },
  { key: 'SENSEX', label: 'SENSEX', page: 'SENSEX' },
  { key: 'BANKNIFTY', label: 'BANKNIFTY', page: 'NIFTYBANK' },
]

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** "22DEC26" / "22-DEC-2026" -> "22 Dec 2026" */
function fmtExpiry(e: string) {
  const m = /^(\d{1,2})-?([A-Z]{3})-?(\d{2,4})$/i.exec(e.trim())
  if (!m) return e
  const mon = m[2].toUpperCase()
  if (!MONTHS.includes(mon)) return e
  return `${Number(m[1])} ${mon[0]}${mon.slice(1).toLowerCase()} ${m[3].length === 2 ? '20' + m[3] : m[3]}`
}
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10)
const int = (v: number) => v.toLocaleString('en-IN')
const tone = (v: number) => (v < 0 ? 'c-bear' : 'c-bull')
const MOOD = { Bullish: 't-bull', Bearish: 't-bear', Sideways: 't-side' }

/** Turn gateway errors into something the reader can act on. */
function friendlyError(e: unknown, staff: boolean) {
  const raw = e instanceof Error ? e.message : ''
  if (!staff) return 'OI data is not available right now. It comes back by itself once the feed is connected.'
  if (/method not allowed|unknown action|404|405/i.test(raw))
    return 'The OI recorder is not on the market-data server yet. Put the latest server/server.mjs on the VPS; the table fills from the next 5-minute candle after that.'
  if (/not connected|session|401|502/i.test(raw))
    return "Alice Blue is not connected. Do today's login on the Broker page; recording resumes on the next 5-minute candle."
  return raw || 'Could not load OI data'
}

interface Props {
  /** Page-level market ('NIFTY' | 'SENSEX' | 'NIFTYBANK'). */
  market: string
  onMarketChange: (pageMarket: string) => void
}

export default function OiChangeMonitor({ market, onMarketChange }: Props) {
  const { hasEditorAccess } = useAuth()
  const name: OiMarket = market === 'SENSEX' ? 'SENSEX' : market === 'NIFTYBANK' ? 'BANKNIFTY' : 'NIFTY50'

  const [mode, setMode] = useState<'live' | 'hist'>('live')
  const [date, setDate] = useState(istToday)
  const [meta, setMeta] = useState<OiMeta | null>(null)
  const [expiry, setExpiry] = useState('')
  const [interval, setIntervalMin] = useState(5)
  const [baseline, setBaseline] = useState<'prev' | 'first'>('prev')
  const [positional, setPositional] = useState(false)
  const [strikes, setStrikes] = useState<number[]>([])
  const [rows, setRows] = useState<OiChangeRow[]>([]) // newest first
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [allCols, setAllCols] = useState(false)
  const [limit, setLimit] = useState(40)
  const [point, setPoint] = useState<number | null>(null)
  const [chain, setChain] = useState<OptionChainRow[]>([])
  const [flashT, setFlashT] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pick, setPick] = useState<Set<number>>(new Set())
  const topRef = useRef<number | null>(null)

  // ----------------------------------------------------------- meta (expiries / strikes)
  const loadMeta = useCallback(
    async (keepExpiry?: string) => {
      try {
        const m = await aliceBlueService.getOiMeta(name, date, keepExpiry)
        setMeta(m)
        const exp = keepExpiry && m.expiries.includes(keepExpiry) ? keepExpiry : m.expiry || ''
        setExpiry(exp)
        setStrikes(m.defaultStrikes)
        setError(null)
        return { exp, strikes: m.defaultStrikes }
      } catch (e: unknown) {
        setError(friendlyError(e, hasEditorAccess))
        return null
      }
    },
    [name, date, hasEditorAccess]
  )

  // ----------------------------------------------------------- rows
  const loadRows = useCallback(
    async (opts: { quiet?: boolean; exp?: string; strikes?: number[] } = {}) => {
      const exp = opts.exp ?? expiry
      if (!exp) return
      if (!opts.quiet) setLoading(true)
      try {
        const r = await aliceBlueService.getOiChange({
          market: name,
          date,
          expiry: exp,
          interval,
          baseline,
          positional,
          strikes: opts.strikes ?? strikes,
        })
        const newest = r.rows.length ? r.rows[r.rows.length - 1].t : null
        if (opts.quiet && topRef.current && newest && newest !== topRef.current) setFlashT(newest)
        topRef.current = newest
        setRows([...r.rows].reverse())
        if (r.strikes.length) setStrikes(r.strikes)
        setNote(r.note || null)
        setError(null)
      } catch (e: unknown) {
        setError(friendlyError(e, hasEditorAccess))
      } finally {
        setLoading(false)
      }
    },
    [name, date, expiry, interval, baseline, positional, strikes, hasEditorAccess]
  )

  // Market / date change -> reload expiries + default strikes, then rows.
  useEffect(() => {
    let alive = true
    void loadMeta().then((m) => {
      if (alive && m?.exp) void loadRows({ exp: m.exp, strikes: m.strikes })
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, date])

  // Interval / baseline / positional change -> reload rows (like the fib dashboard).
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    void loadRows()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval, baseline, positional])

  // Live mode: refresh every 60s while the market is open.
  useEffect(() => {
    if (mode !== 'live') return
    const id = setInterval(() => {
      if (!document.hidden && isMarketOpenIST()) void loadRows({ quiet: true })
    }, 60000)
    return () => clearInterval(id)
  }, [mode, loadRows])

  useEffect(() => {
    if (!flashT) return
    const id = setTimeout(() => setFlashT(null), 2500)
    return () => clearTimeout(id)
  }, [flashT])

  // Change by strike comes from the live option chain, so only today has it.
  const showChain = mode === 'live' && Boolean(expiry)
  useEffect(() => {
    setChain([])
    if (!showChain) return
    let alive = true
    const load = () =>
      aliceBlueService
        .getOptionChain(name, expiry)
        .then((r) => alive && setChain(r.rows || []))
        .catch(() => undefined)
    void load()
    const id = setInterval(() => {
      if (!document.hidden && isMarketOpenIST()) void load()
    }, 60000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [name, expiry, showChain])

  // ----------------------------------------------------------- derived
  const latest = rows[0]
  const reading = latest && oiReading(latest)
  const atm = meta?.defaultStrikes.length ? meta.defaultStrikes[Math.floor(meta.defaultStrikes.length / 2)] : null

  const chart = useMemo(() => {
    const asc = [...rows].reverse()
    if (!asc.length) return null
    const top = Math.max(...asc.map((r) => r.diff), 1)
    const low = Math.min(...asc.map((r) => r.diff), -1)
    const y = (v: number) => 10 + ((top - v) / (top - low)) * 230
    const w = 1000 / Math.max(asc.length, 12)
    const ltps = asc.map((r) => r.ltp).filter((v): v is number => v !== null)
    const ph = Math.max(...ltps)
    const pl = Math.min(...ltps)
    const line = asc
      .map((r, i) => (r.ltp === null ? '' : `${((i + 0.5) * w).toFixed(1)},${(20 + ((ph - r.ltp) / (ph - pl || 1)) * 200).toFixed(1)}`))
      .filter(Boolean)
      .join(' ')
    return { asc, y, w, line, zero: y(0) }
  }, [rows])
  const picked = chart && point !== null ? chart.asc[point] : null

  const near = useMemo(() => {
    const withData = chain.filter((r) => r.callChange || r.putChange)
    if (!withData.length) return []
    const mid = latest?.ltp ?? atm ?? withData[Math.floor(withData.length / 2)].strike
    const at = withData.reduce((best, r, i) => (Math.abs(r.strike - mid) < Math.abs(withData[best].strike - mid) ? i : best), 0)
    return withData.slice(Math.max(0, at - 4), at + 5).reverse().map((r) => ({ ...r, at: r.strike === withData[at].strike }))
  }, [chain, latest?.ltp, atm])
  const widest = Math.max(1, ...near.flatMap((r) => [Math.abs(r.callChange), Math.abs(r.putChange)]))

  const x = allCols ? '' : 'hidden md:table-cell'
  const th = 'whitespace-nowrap border-b border-[#2A2542] px-2.5 py-2.5 text-right text-xs font-semibold text-[#A9A4C4] md:px-3'
  const td = 'whitespace-nowrap border-b border-[#1A172A] px-2.5 py-2.5 text-right md:px-3'
  const stat = (label: string, value: string, cls = '') => (
    <div>
      <dt className="text-[13px] text-[#8F89AE]">{label}</dt>
      <dd key={value} className={`text-xl font-extrabold ze-popin ${cls}`}>
        {value}
      </dd>
    </div>
  )

  return (
    <div className="mx-auto max-w-[1440px]">
      <div className="flex flex-wrap items-center gap-2.5 px-3.5 pt-3 lg:px-5 lg:pt-4">
        <h1 className="mr-auto text-[22px] font-extrabold max-lg:hidden">Open interest</h1>
        <div className="ze-seg w-full sm:w-auto" role="group" aria-label="Market">
          {NAMES.map((n) => (
            <button key={n.key} type="button" aria-pressed={n.key === name} className={`flex-1 ${n.key === name ? 'on' : ''}`} onClick={() => onMarketChange(n.page)}>
              {n.label}
            </button>
          ))}
        </div>
        <select
          aria-label="Expiry date"
          className="ze-in !w-auto flex-1 sm:flex-none"
          value={expiry}
          onChange={async (e) => {
            const m = await loadMeta(e.target.value)
            if (m?.exp) void loadRows({ exp: m.exp, strikes: m.strikes })
          }}
        >
          {!meta?.expiries.length && <option value="">Expiry</option>}
          {meta?.expiries.map((e) => (
            <option key={e} value={e}>
              {fmtExpiry(e)}
            </option>
          ))}
        </select>
        <div className="ze-seg" role="group" aria-label="Minutes between readings">
          {[5, 15, 30, 60].map((m) => (
            <button key={m} type="button" aria-pressed={interval === m} className={interval === m ? 'on' : ''} onClick={() => setIntervalMin(m)}>
              {m}m
            </button>
          ))}
        </div>
        <button type="button" className={`ze-btn ze-sec ${optionsOpen ? '!bg-[#2C2550]' : ''}`} aria-expanded={optionsOpen} onClick={() => setOptionsOpen(!optionsOpen)}>
          <SlidersHorizontal size={15} /> Options
        </button>
      </div>

      {optionsOpen && (
        <div className="ze-card ze-popin mx-3.5 mt-3 grid gap-4 p-4 sm:grid-cols-2 lg:mx-5 lg:grid-cols-4">
          <label>
            <span className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">Day</span>
            <select
              className="ze-in"
              value={mode === 'live' ? 'live' : date}
              onChange={(e) => {
                const live = e.target.value === 'live'
                setMode(live ? 'live' : 'hist')
                setDate(live ? istToday() : e.target.value)
              }}
            >
              <option value="live">Today, live</option>
              {meta?.days.filter((d) => d !== istToday()).map((d) => (
                <option key={d} value={d}>
                  {fmtDay(d)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">Compare with</span>
            <select className="ze-in" value={baseline} onChange={(e) => setBaseline(e.target.value as 'prev' | 'first')}>
              <option value="prev">Yesterday's close</option>
              <option value="first">First reading of the day</option>
            </select>
          </label>
          <div>
            <span className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">Strikes</span>
            <button
              type="button"
              className="ze-btn ze-sec w-full"
              disabled={!meta?.strikes.length}
              onClick={() => {
                setPick(new Set(strikes))
                setPickerOpen(true)
              }}
            >
              {strikes.length ? `${strikes.length} strikes, change` : 'Choose strikes'}
            </button>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 self-end py-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[#7C5CFF]" checked={positional} onChange={(e) => setPositional(e.target.checked)} />
            Show total open interest
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="mx-3.5 mt-3 rounded-[12px] bg-[#33240F] px-4 py-3 text-sm text-[#FFD9A8] lg:mx-5">
          {error}
        </p>
      )}

      {!latest ? (
        !error && (
          <div className="grid min-h-[300px] place-items-center px-6 text-center text-sm text-[#A9A4C4]">
            {loading || !meta ? (
              <span className="flex items-center gap-2">
                <Loader2 size={17} className="animate-spin" /> Loading open interest
              </span>
            ) : (
              note || 'No readings for this day yet. The first one comes a few minutes after the market opens.'
            )}
          </div>
        )
      ) : (
        <div className="grid gap-3 px-3.5 pt-3 lg:grid-cols-12 lg:gap-3.5 lg:px-5 lg:pt-3.5">
          <section className="ze-card ze-rise flex flex-col p-5 lg:col-span-4">
            <div className="flex items-center justify-between">
              <span className={`ze-tag ${MOOD[latest.sentiment]}`}>
                <span className={`ze-dot ${mode === 'live' && isMarketOpenIST() ? 'ze-pulse' : ''}`} /> {latest.sentiment}
              </span>
              <button type="button" className="ze-tb -my-2" aria-label="Load again" title="Load again" disabled={loading} onClick={() => void loadRows()}>
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
            <h2 className="mt-3 text-2xl font-extrabold tracking-[-0.01em]">{reading!.head}</h2>
            <p className="mt-1.5 text-sm text-[#A9A4C4]">{reading!.text}</p>
            <dl className="mt-auto grid grid-cols-2 gap-4 pt-5">
              {stat(positional ? 'Call open interest' : 'Calls added', lakh(positional ? latest.call_abs : latest.call, !positional), 'c-bear')}
              {stat(positional ? 'Put open interest' : 'Puts added', lakh(positional ? latest.put_abs : latest.put, !positional), 'c-bull')}
              {stat('Net PCR', latest.pcr === null ? '–' : latest.pcr.toFixed(2))}
              {stat('Strength', `${Math.abs(latest.strength)}%`)}
            </dl>
          </section>

          {chart && (
            <section className="ze-card ze-rise px-4 py-4 lg:col-span-8 lg:px-5" style={{ animationDelay: '70ms' }}>
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <h2 className="text-base font-bold">Puts minus calls, through the day</h2>
                <span className="text-[13px] text-[#A9A4C4]">
                  {picked ? (
                    <>
                      {picked.time.slice(0, 5)} <strong className={tone(picked.diff)}>{lakh(picked.diff)}</strong>
                      {picked.ltp !== null && `, price ${fmtPrice(picked.ltp)}`}
                    </>
                  ) : (
                    'Touch a bar to read it'
                  )}
                </span>
              </div>
              <div
                className="relative mt-3 h-[220px] touch-pan-y lg:h-[250px]"
                onPointerLeave={() => setPoint(null)}
                onPointerMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  const i = Math.floor((((e.clientX - r.left) / r.width) * 1000) / chart.w)
                  setPoint(i >= 0 && i < chart.asc.length ? i : null)
                }}
                onPointerDown={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  const i = Math.floor((((e.clientX - r.left) / r.width) * 1000) / chart.w)
                  setPoint(i >= 0 && i < chart.asc.length ? i : null)
                }}
              >
                <svg viewBox="0 0 1000 250" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="img" aria-label={`Put minus call open interest through the day. Now ${lakh(latest.diff)}.`}>
                  <line x1="0" x2="1000" y1={chart.zero} y2={chart.zero} stroke="#4A4468" vectorEffect="non-scaling-stroke" />
                  <g key={`${name}${interval}${date}`} className="ze-gy" style={{ transformOrigin: `0 ${chart.zero}px` }}>
                    {chart.asc.map((r, i) => (
                      <rect
                        key={r.t}
                        x={i * chart.w + chart.w * 0.18}
                        width={chart.w * 0.64}
                        y={Math.min(chart.y(r.diff), chart.zero)}
                        height={Math.max(1, Math.abs(chart.y(r.diff) - chart.zero))}
                        fill={r.diff >= 0 ? '#2BD9A8' : '#FF6680'}
                        opacity={point === null || point === i ? 1 : 0.45}
                      />
                    ))}
                  </g>
                  <polyline points={chart.line} fill="none" stroke="#A996FF" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
              <div className="mt-1.5 flex justify-between text-xs text-[#8F89AE]">
                <span>{chart.asc[0].time.slice(0, 5)}</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-[#A996FF]" /> Index price
                </span>
                <span>{latest.time.slice(0, 5)}</span>
              </div>
            </section>
          )}

          {near.length > 0 && (
            <section className="ze-card ze-rise px-4 py-4 lg:col-span-12 lg:px-5" style={{ animationDelay: '140ms' }}>
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <h2 className="text-base font-bold">Change by strike</h2>
                <span className="text-[13px] text-[#8F89AE]">Long call bars often act as resistance, long put bars as support</span>
              </div>
              <div className="mb-1 mt-3 grid grid-cols-[1fr_64px_1fr] gap-2 text-[13px] font-bold">
                <span className="text-right c-bear">Calls</span>
                <span className="text-center text-[#8F89AE]">Strike</span>
                <span className="c-bull">Puts</span>
              </div>
              {near.map((r) => (
                <div key={r.strike} className={`grid min-h-[30px] grid-cols-[1fr_64px_1fr] items-center gap-2 rounded-[6px] text-sm ${r.at ? 'bg-[#1D1836]' : 'hover:bg-[#161326]'}`}>
                  <span className="flex items-center justify-end gap-2">
                    <span className="text-xs text-[#A9A4C4]">{lakh(r.callChange)}</span>
                    {/* A falling count is drawn hollow, so it never reads as new selling */}
                    <i
                      className={`ze-gr block h-3.5 rounded-[3px] transition-[width] duration-500 ${r.callChange < 0 ? 'border border-[#FF6680]' : 'bg-[#FF6680]'}`}
                      style={{ width: `${(Math.abs(r.callChange) / widest) * 70}%` }}
                    />
                  </span>
                  <strong className="text-center">{int(r.strike)}</strong>
                  <span className="flex items-center gap-2">
                    <i
                      className={`ze-gl block h-3.5 rounded-[3px] transition-[width] duration-500 ${r.putChange < 0 ? 'border border-[#2BD9A8]' : 'bg-[#2BD9A8]'}`}
                      style={{ width: `${(Math.abs(r.putChange) / widest) * 70}%` }}
                    />
                    <span className="text-xs text-[#A9A4C4]">{lakh(r.putChange)}</span>
                  </span>
                </div>
              ))}
            </section>
          )}

          <section className="ze-card ze-rise overflow-hidden lg:col-span-12" style={{ animationDelay: '210ms' }}>
            <div className="flex items-center justify-between px-4 pb-1 pt-3 lg:px-5">
              <h2 className="text-base font-bold">Every {interval} minutes</h2>
              <button type="button" className="ze-tb !text-[#BBAAFF] md:!hidden" onClick={() => setAllCols(!allCols)}>
                {allCols ? 'Fewer columns' : 'All columns'}
              </button>
            </div>
            <div className="max-h-[520px] overflow-auto px-1.5 pb-2 lg:px-2">
              <table className="w-full border-separate border-spacing-0 text-[13px] lg:text-sm">
                <thead className="sticky top-0 z-[1] bg-[#100E1B]">
                  <tr>
                    <th scope="col" className={`${th} !text-left`}>Time</th>
                    <th scope="col" className={th}>Price</th>
                    <th scope="col" className={`${th} ${x}`}>{positional ? 'Call OI' : 'Calls'}</th>
                    <th scope="col" className={`${th} ${x}`}>{positional ? 'Put OI' : 'Puts'}</th>
                    <th scope="col" className={th}>Puts − calls</th>
                    <th scope="col" className={`${th} ${x}`}>Strength</th>
                    <th scope="col" className={`${th} ${x}`}>Last change</th>
                    <th scope="col" className={`${th} ${x}`}>PCR</th>
                    <th scope="col" className={`${th} ${x}`}>Price break</th>
                    <th scope="col" className={`${th} ${x}`}>OI break</th>
                    <th scope="col" className={th}>Mood</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, limit).map((r) => (
                    <tr key={r.t} className={`transition-colors duration-700 hover:bg-[#141122] ${flashT === r.t ? 'bg-[#2C2550]' : ''}`}>
                      <th scope="row" className={`${td} !text-left font-bold`}>{r.time.slice(0, 5)}</th>
                      <td className={td}>{r.ltp === null ? '–' : fmtPrice(r.ltp)}</td>
                      <td className={`${td} ${x}`} title={int(positional ? r.call_abs : r.call)}>{lakh(positional ? r.call_abs : r.call, !positional)}</td>
                      <td className={`${td} ${x}`} title={int(positional ? r.put_abs : r.put)}>{lakh(positional ? r.put_abs : r.put, !positional)}</td>
                      <td className={`${td} font-bold ${tone(r.diff)}`} title={int(r.diff)}>{lakh(r.diff)}</td>
                      <td className={`${td} ${x} ${tone(r.strength)}`}>{Math.abs(r.strength)}%</td>
                      <td className={`${td} ${x} ${tone(r.chg)}`} title={int(r.chg)}>
                        {r.chg >= 0 ? '↑' : '↓'} {lakh(Math.abs(r.chg), false)} ({Math.abs(r.chg_pct).toFixed(1)}%)
                      </td>
                      <td className={`${td} ${x}`}>{r.pcr === null ? '–' : r.pcr.toFixed(2)}</td>
                      <td className={`${td} ${x}`}>{r.brk ? <span className={r.brk.type === 'DLB' ? 'c-bear' : 'c-bull'}>{r.brk.type === 'DLB' ? 'Day low' : 'Day high'} {fmtPrice(r.brk.level)}</span> : '–'}</td>
                      <td className={`${td} ${x}`}>{r.oi_brk ? <span className={r.oi_brk === 'low' ? 'c-bear' : 'c-bull'}>{r.oi_brk === 'low' ? 'Day low' : 'Day high'}</span> : '–'}</td>
                      <td className={td}>
                        <span className={`ze-tag ${MOOD[r.sentiment]}`}>{r.sentiment}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > limit && (
                <button type="button" className="ze-tb w-full" onClick={() => setLimit(rows.length)}>
                  Show all {rows.length} readings
                </button>
              )}
            </div>
          </section>
          <p className="text-xs text-[#8F89AE] lg:col-span-12">
            L = lakh, Cr = crore. {mode === 'live' ? 'New readings every 5 minutes while the market is open.' : `Readings of ${fmtDay(date)}.`}
          </p>
        </div>
      )}

      {pickerOpen && meta && (
        <div className="ze-overlay ze-fade" onClick={() => setPickerOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Choose strikes" className="ze-pop ze-popin w-full max-w-xl p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                Choose strikes <span className="text-sm font-medium text-[#A9A4C4]">{pick.size} selected</span>
              </h3>
              <button type="button" className="ze-tb" aria-label="Close" onClick={() => setPickerOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="mt-3 grid max-h-[46vh] grid-cols-4 gap-1.5 overflow-auto sm:grid-cols-6">
              {meta.strikes.map((k) => {
                const on = pick.has(k)
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const next = new Set(pick)
                      if (on) next.delete(k)
                      else next.add(k)
                      setPick(next)
                    }}
                    className={`min-h-[42px] rounded-[8px] text-sm font-semibold ${on ? 'bg-[#5B3BE0] text-white' : 'bg-[#1B172C] text-[#A9A4C4]'} ${k === atm ? 'ring-2 ring-[#FFAE52]' : ''}`}
                  >
                    {int(k)}
                  </button>
                )
              })}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="ze-chip" onClick={() => setPick(new Set(meta.defaultStrikes))}>Around the price</button>
              <button type="button" className="ze-chip" onClick={() => setPick(new Set(meta.strikes))}>All</button>
              <button type="button" className="ze-chip" onClick={() => setPick(new Set())}>None</button>
              <button
                type="button"
                className="ze-btn ze-pri ml-auto"
                disabled={!pick.size}
                onClick={() => {
                  const next = [...pick].sort((a, b) => a - b)
                  setStrikes(next)
                  setPickerOpen(false)
                  void loadRows({ strikes: next })
                }}
              >
                Use these
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
