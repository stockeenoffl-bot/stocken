import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Cell,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ChartTooltip,
  ReferenceLine,
} from 'recharts'
import {
  aliceBlueService,
  type OiChangeRow,
  type OiMarket,
  type OiMeta,
} from '@/services/aliceBlueService'
import { isMarketOpenIST } from '@/lib/candles'

/**
 * OI change monitor - the same table as the fib-swing dashboard (oi.py):
 * for the selected strikes of one expiry, per 5/15/30/60-minute candle, the
 * change in Call / Put OI since the previous day's close (or the day's first
 * candle), Diff, Strength, direction of change, Net PCR, day high/low breaks
 * and sentiment. Built on the server from real Alice Blue option-chain
 * snapshots recorded every 5 minutes.
 */

const NAMES: { key: OiMarket; label: string; index: string; page: string }[] = [
  { key: 'NIFTY50', label: 'NIFTY', index: 'NIFTY 50', page: 'NIFTY' },
  { key: 'SENSEX', label: 'SENSEX', index: 'SENSEX', page: 'SENSEX' },
  { key: 'BANKNIFTY', label: 'BANKNIFTY', index: 'NIFTY BANK', page: 'NIFTYBANK' },
]

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** "22DEC26" / "22-DEC-2026" -> "22-Dec-2026" */
function fmtExpiry(e: string) {
  const m = /^(\d{1,2})-?([A-Z]{3})-?(\d{2,4})$/i.exec(e.trim())
  if (!m) return e
  const mon = m[2].toUpperCase()
  if (!MONTHS.includes(mon)) return e
  const year = m[3].length === 2 ? '20' + m[3] : m[3]
  return `${m[1].padStart(2, '0')}-${mon[0]}${mon.slice(1).toLowerCase()}-${year}`
}

const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10)
const fmtInt = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-IN'))
const fmt2 = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtLakhCr = (v: number) => (Math.abs(v) >= 1e7 ? (v / 1e7).toFixed(2) + ' Cr' : (v / 1e5).toFixed(1) + ' L')

/** Turn gateway errors into something an admin can act on. */
function friendlyError(e: any) {
  const raw = String(e?.message || '')
  if (/method not allowed|unknown action|404|405/i.test(raw))
    return 'The OI recorder is not on the market-data server yet. Deploy the updated server/server.mjs to the VPS; the table fills from the next 5-minute candle after that.'
  if (/not connected|session|401|502/i.test(raw))
    return 'Alice Blue is not connected. Generate today\'s session on the Broker page; recording resumes on the next 5-minute candle.'
  return raw || 'Could not load OI data'
}

const BEAR = 'bg-rose-500/15 text-rose-400 border border-rose-500/50'
const BULL = 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/50'
const SIDE = 'bg-amber-500/15 text-amber-400 border border-amber-500/40'

interface Props {
  /** Page-level market ('NIFTY' | 'SENSEX' | 'NIFTYBANK' | 'FINNIFTY'). */
  market: string
  onMarketChange: (pageMarket: string) => void
}

export default function OiChangeMonitor({ market, onMarketChange }: Props) {
  const name: OiMarket = market === 'SENSEX' ? 'SENSEX' : market === 'NIFTYBANK' ? 'BANKNIFTY' : 'NIFTY50'
  const nameInfo = NAMES.find((n) => n.key === name)!

  const [mode, setMode] = useState<'live' | 'hist'>('live')
  const [date, setDate] = useState(istToday)
  const [meta, setMeta] = useState<OiMeta | null>(null)
  const [expiry, setExpiry] = useState('')
  const [interval, setIntervalMin] = useState(5)
  const [baseline, setBaseline] = useState<'prev' | 'first'>('prev')
  const [positional, setPositional] = useState(false)
  const [showGraph, setShowGraph] = useState(false)
  const [strikes, setStrikes] = useState<number[]>([])
  const [rows, setRows] = useState<OiChangeRow[]>([]) // newest first
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [rpp, setRpp] = useState(100)
  const [page, setPage] = useState(0)
  const [flashT, setFlashT] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pick, setPick] = useState<Set<number>>(new Set())
  const [prevClose, setPrevClose] = useState<number | null>(null)
  const topRef = useRef<number | null>(null)

  // ----------------------------------------------------------- meta (expiries / strikes)
  const loadMeta = useCallback(
    async (keepExpiry?: string) => {
      try {
        const m = await aliceBlueService.getOiMeta(name, date, keepExpiry)
        setMeta(m)
        setPrevClose(m.prevClose)
        const exp = keepExpiry && m.expiries.includes(keepExpiry) ? keepExpiry : m.expiry || ''
        setExpiry(exp)
        setStrikes(m.defaultStrikes)
        setError(null)
        return { exp, strikes: m.defaultStrikes }
      } catch (e: any) {
        setError(friendlyError(e))
        return null
      }
    },
    [name, date]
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
        setPrevClose(r.prevClose)
        setNote(r.note || null)
        setError(null)
        if (!opts.quiet) setPage(0)
      } catch (e: any) {
        setError(friendlyError(e))
      } finally {
        setLoading(false)
      }
    },
    [name, date, expiry, interval, baseline, positional, strikes]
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

  // ----------------------------------------------------------- derived
  const latest = rows[0]
  const underlying = useMemo(() => {
    if (!latest || latest.ltp == null) return null
    const ch = prevClose ? latest.ltp - prevClose : null
    return { ltp: latest.ltp, ch, pct: ch != null && prevClose ? (ch / prevClose) * 100 : null }
  }, [latest, prevClose])

  const pageRows = rows.slice(page * rpp, page * rpp + rpp)
  const graph = useMemo(
    () => [...rows].reverse().map((r) => ({ time: r.time.slice(0, 5), diff: r.diff, ltp: r.ltp, pcr: r.pcr })),
    [rows]
  )
  const atm = meta?.defaultStrikes.length ? meta.defaultStrikes[Math.floor(meta.defaultStrikes.length / 2)] : null

  // ----------------------------------------------------------- render helpers
  const selectCls =
    'min-w-[140px] px-3 py-2 text-xs rounded-md border bg-[var(--bg-primary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-indigo)] disabled:opacity-50'
  const label = 'text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1.5'

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="p-4 rounded-lg border bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-sm space-y-3">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <div>
            <span className={label}>Mode</span>
            <div className="flex items-center gap-3 py-2">
              {(['live', 'hist'] as const).map((m) => (
                <label key={m} className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="radio"
                    checked={mode === m}
                    onChange={() => {
                      setMode(m)
                      if (m === 'live') setDate(istToday())
                    }}
                    className="accent-[var(--accent-indigo)]"
                  />
                  {m === 'live' ? 'Live data' : 'Historical'}
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className={label}>Name</span>
            <select
              value={name}
              onChange={(e) => onMarketChange(NAMES.find((n) => n.key === e.target.value)!.page)}
              className={selectCls}
            >
              {NAMES.map((n) => (
                <option key={n.key} value={n.key}>{n.label}</option>
              ))}
            </select>
          </div>

          <div>
            <span className={label}>Date</span>
            {mode === 'live' ? (
              <input type="date" value={date} disabled className={selectCls} />
            ) : (
              <select value={date} onChange={(e) => setDate(e.target.value)} className={selectCls}>
                {!meta?.days.includes(date) && <option value={date}>{date.split('-').reverse().join('-')}</option>}
                {(meta?.days || []).map((d) => (
                  <option key={d} value={d}>{d.split('-').reverse().join('-')}</option>
                ))}
              </select>
            )}
          </div>

          <div>
            <span className={label}>Expiry Date</span>
            <select
              value={expiry}
              onChange={async (e) => {
                const m = await loadMeta(e.target.value)
                if (m?.exp) void loadRows({ exp: m.exp, strikes: m.strikes })
              }}
              className={selectCls}
            >
              {(meta?.expiries || []).length === 0 && <option value="">—</option>}
              {(meta?.expiries || []).map((x) => (
                <option key={x} value={x}>{fmtExpiry(x)}</option>
              ))}
            </select>
          </div>

          <div>
            <span className={label}>Time Interval</span>
            <select value={interval} onChange={(e) => setIntervalMin(Number(e.target.value))} className={selectCls}>
              {[5, 15, 30, 60].map((m) => (
                <option key={m} value={m}>{m} min</option>
              ))}
            </select>
          </div>

          <div>
            <span className={label}>Baseline</span>
            <select value={baseline} onChange={(e) => setBaseline(e.target.value as 'prev' | 'first')} className={selectCls}>
              <option value="prev">Prev. close OI</option>
              <option value="first">First candle</option>
            </select>
          </div>

          <div>
            <span className={label}>Action</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void loadRows()}
                disabled={loading || !expiry}
                className="px-5 py-2 rounded-md text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 min-w-[64px] flex justify-center"
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : 'Go'}
              </button>
              <button
                onClick={() => {
                  setPick(new Set(strikes))
                  setPickerOpen(true)
                }}
                disabled={!meta?.strikes.length}
                className="px-3 py-2 rounded-md text-xs font-semibold border border-rose-500/60 text-rose-400 hover:bg-rose-500/10 disabled:opacity-40"
              >
                Change Strike Prices
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 pb-1">
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={showGraph} onChange={(e) => setShowGraph(e.target.checked)} className="accent-[var(--accent-indigo)]" />
              Show Graph View
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={positional} onChange={(e) => setPositional(e.target.checked)} className="accent-[var(--accent-indigo)]" />
              Show positional Data
            </label>
          </div>
        </div>

        <div className="flex flex-wrap justify-between gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
          <div>
            <b className="text-[var(--text-primary)]">Selected Strike Prices:</b>{' '}
            {strikes.length ? strikes.join(', ') : '—'}
          </div>
          <div>
            {underlying ? (
              <>
                Underlying: <b className="text-[var(--text-primary)]">{nameInfo.index}</b> at{' '}
                <b className="text-[var(--text-primary)]">{fmt2(underlying.ltp)}</b>, Chg:{' '}
                <span className={underlying.ch != null && underlying.ch < 0 ? 'text-rose-400' : 'text-emerald-400'}>
                  {underlying.ch == null ? '—' : `${fmt2(underlying.ch)} ( ${fmt2(underlying.pct)}% )`}
                </span>{' '}
                as on {latest.date} {latest.time} IST
              </>
            ) : (
              '—'
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-300">{error}</div>
      )}

      {/* Graph */}
      {showGraph && graph.length > 0 && (
        <div className="p-4 rounded-lg border bg-[var(--bg-secondary)] border-[var(--border-subtle)] h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={graph} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} />
              <YAxis yAxisId="diff" tickFormatter={fmtLakhCr} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} width={60} />
              <YAxis yAxisId="ltp" orientation="right" domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#818cf8' }} width={55} />
              <YAxis yAxisId="pcr" orientation="right" hide domain={['auto', 'auto']} />
              <ChartTooltip
                contentStyle={{ background: 'var(--bg-primary)', border: '1px solid var(--border-subtle)', fontSize: 11 }}
                formatter={(v: any, k: any) => (k === 'diff' ? fmtInt(v) : k === 'pcr' ? fmt2(v) : fmt2(v))}
              />
              <ReferenceLine yAxisId="diff" y={0} stroke="var(--text-muted)" />
              <Bar yAxisId="diff" dataKey="diff" name="Diff in OI" opacity={0.6}>
                {graph.map((g, i) => (
                  <Cell key={i} fill={g.diff >= 0 ? '#10b981' : '#f43f5e'} />
                ))}
              </Bar>
              <Line yAxisId="ltp" dataKey="ltp" name={`${nameInfo.label} LTP`} stroke="#818cf8" dot={false} strokeWidth={2} />
              <Line yAxisId="pcr" dataKey="pcr" name="Net PCR" stroke="#f59e0b" dot={false} strokeWidth={2} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border bg-[var(--bg-secondary)] border-[var(--border-subtle)] overflow-hidden">
        <div className="overflow-auto max-h-[640px]">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="sticky top-0 bg-[var(--bg-secondary)] z-10">
              <tr className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">
                {[
                  '',
                  'Date',
                  'Time',
                  'LTP',
                  'Day H/L Break',
                  positional ? 'Call OI' : 'Chng. In Call OI',
                  positional ? 'Put OI' : 'Chng. In Put OI',
                  'Diff. in OI',
                  'Strength',
                  'Direction of chng.',
                  'Chng. In Direction',
                  'Direction of chng. %',
                  'Net PCR',
                  'Day High/Low Diff. in OI',
                  'Sentiment',
                ].map((h, i) => (
                  <th key={i} className="px-3 py-3 font-semibold text-center whitespace-normal min-w-[56px]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={15} className="px-3 py-10 text-center text-[var(--text-muted)]">
                    {loading ? 'Loading OI…' : note || (expiry ? 'No rows yet' : 'No expiry available')}
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => {
                  const s = r.strength
                  const dots = '•'.repeat(Math.abs(s) >= 60 ? 3 : Math.abs(s) >= 35 ? 2 : 1)
                  const neg = (v: number) => (v < 0 ? 'text-rose-400' : 'text-emerald-400')
                  return (
                    <tr
                      key={r.t}
                      className={`border-b border-[var(--border-subtle)] last:border-0 hover:bg-[var(--bg-tertiary)] transition-colors ${
                        flashT === r.t ? 'bg-indigo-500/15' : ''
                      }`}
                    >
                      <td className="px-3 py-2.5 text-center text-[var(--text-muted)]">{r.n}</td>
                      <td className="px-3 py-2.5 text-center text-[var(--text-secondary)]">{r.date}</td>
                      <td className="px-3 py-2.5 text-center font-semibold text-[var(--text-primary)]">{r.time}</td>
                      <td className="px-3 py-2.5 text-center font-semibold text-[var(--text-primary)]">{fmt2(r.ltp)}</td>
                      <td className="px-3 py-2.5 text-center">
                        {r.brk ? (
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${r.brk.type === 'DLB' ? BEAR : BULL}`}>
                            {r.brk.type === 'DLB' ? 'D.L.B.' : 'D.H.B.'} ({fmt2(r.brk.level)})
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center text-[var(--text-secondary)]">{fmtInt(positional ? r.call_abs : r.call)}</td>
                      <td className="px-3 py-2.5 text-center text-[var(--text-secondary)]">{fmtInt(positional ? r.put_abs : r.put)}</td>
                      <td className={`px-3 py-2.5 text-center font-semibold ${neg(r.diff)}`}>{fmtInt(r.diff)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`inline-flex items-center rounded-full overflow-hidden border text-[11px] font-bold ${
                            s < 0 ? 'border-rose-500 text-rose-400' : 'border-emerald-500 text-emerald-400'
                          }`}
                        >
                          <b className={`px-2 ${s < 0 ? 'bg-rose-500/20' : 'bg-emerald-500/20'}`}>{s}%</b>
                          <i className="px-2 not-italic tracking-widest min-w-[38px] text-left">{dots}</i>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`inline-grid place-items-center w-7 h-[22px] rounded font-extrabold ${
                            r.chg >= 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                          }`}
                        >
                          {r.chg >= 0 ? '↑' : '↓'}
                        </span>
                      </td>
                      <td className={`px-3 py-2.5 text-center ${neg(r.chg)}`}>{fmtInt(r.chg)}</td>
                      <td className={`px-3 py-2.5 text-center ${neg(r.chg_pct)}`}>{fmt2(r.chg_pct)} %</td>
                      <td className="px-3 py-2.5 text-center text-[var(--text-primary)]">{r.pcr == null ? '-' : fmt2(r.pcr)}</td>
                      <td className="px-3 py-2.5 text-center">
                        {r.oi_brk ? (
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${r.oi_brk === 'low' ? BEAR : BULL}`}>
                            {r.oi_brk === 'low' ? 'Day Low Break' : 'Day High Break'}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded text-[11px] font-bold ${
                            r.sentiment === 'Bearish' ? BEAR : r.sentiment === 'Bullish' ? BULL : SIDE
                          }`}
                        >
                          {r.sentiment}
                        </span>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
          <div className="flex items-center gap-2">
            Rows per page:
            <select
              value={rpp}
              onChange={(e) => { setRpp(Number(e.target.value)); setPage(0) }}
              className="px-2 py-1 rounded border bg-[var(--bg-primary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
            >
              {[25, 50, 100].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3">
            <span>
              {rows.length ? page * rpp + 1 : 0} - {Math.min(rows.length, page * rpp + rpp)} of {rows.length}
            </span>
            <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="px-2 py-1 rounded hover:bg-[var(--bg-tertiary)] disabled:opacity-40">
              ‹ Previous
            </button>
            <button
              onClick={() => setPage((p) => ((p + 1) * rpp < rows.length ? p + 1 : p))}
              disabled={(page + 1) * rpp >= rows.length}
              className="px-2 py-1 rounded hover:bg-[var(--bg-tertiary)] disabled:opacity-40"
            >
              Next ›
            </button>
          </div>
        </div>
      </div>

      {/* Strike picker */}
      {pickerOpen && meta && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setPickerOpen(false)}>
          <div
            className="w-full max-w-xl rounded-lg border bg-[var(--bg-secondary)] border-[var(--border-subtle)] p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Change Strike Prices <span className="text-[var(--text-muted)] font-normal">· {pick.size} selected</span>
              </h3>
              <button onClick={() => setPickerOpen(false)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-5 sm:grid-cols-6 gap-1.5 max-h-[360px] overflow-auto">
              {meta.strikes.map((k) => {
                const on = pick.has(k)
                return (
                  <button
                    key={k}
                    onClick={() => {
                      const next = new Set(pick)
                      if (on) next.delete(k)
                      else next.add(k)
                      setPick(next)
                    }}
                    className={`py-1.5 rounded text-xs border ${
                      on
                        ? 'bg-[var(--accent-indigo)] text-white border-transparent'
                        : 'bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                    } ${k === atm ? 'ring-1 ring-amber-400' : ''}`}
                  >
                    {k}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex gap-2">
                <button onClick={() => setPick(new Set(meta.defaultStrikes))} className="px-3 py-1.5 rounded text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  ATM ± 7
                </button>
                <button onClick={() => setPick(new Set(meta.strikes))} className="px-3 py-1.5 rounded text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  All
                </button>
                <button onClick={() => setPick(new Set())} className="px-3 py-1.5 rounded text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  None
                </button>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setPickerOpen(false)} className="px-3 py-1.5 rounded text-xs text-[var(--text-secondary)]">
                  Cancel
                </button>
                <button
                  disabled={!pick.size}
                  onClick={() => {
                    const next = [...pick].sort((a, b) => a - b)
                    setStrikes(next)
                    setPickerOpen(false)
                    void loadRows({ strikes: next })
                  }}
                  className="px-4 py-1.5 rounded text-xs font-bold text-white bg-[var(--accent-indigo)] disabled:opacity-40"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
