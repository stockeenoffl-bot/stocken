import { useEffect, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import LiveChart from '@/components/charts/LiveChart'
import PriceNow, { type LiveQuote } from '@/components/PriceNow'
import { useAuth } from '@/contexts/AuthContext'
import { useMarket } from '@/contexts/MarketContext'
import { useLiveMarket } from '@/hooks/useLiveMarket'
import type { RangeKey, Timeframe } from '@/lib/candles'
import { LEVEL, MAX_ZONES, hi, levelName, lo, publishedLevels, px, rangeText, type ChartLevel, type LevelType } from '@/lib/levels'
import { analysisService } from '@/services/analysisService'
import { broadcastSyncService, type LiveMarketData } from '@/services/broadcastSyncService'
import type { ChartDrawing } from '@/types/chart'

type Bias = LiveMarketData['bias']

/** Everything the admin writes for one market. */
interface Plan {
  levels: ChartLevel[]
  invalidation: number
  bias: Bias
  line: string
  notes: string
  drawings: ChartDrawing[]
}

const EMPTY: Plan = { levels: [], invalidation: 0, bias: 'neutral', line: '', notes: '', drawings: [] }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const num = (v: string) => Math.max(0, Number(v) || 0)

/** The plan members see now. */
function livePlan(d: LiveMarketData): Plan {
  if (!d.published) return EMPTY
  const { levels, invalidation } = publishedLevels(d)
  return { levels, invalidation: invalidation ?? 0, bias: d.bias, line: d.biasStatement || '', notes: d.notes || '', drawings: d.drawings || [] }
}

// Unpublished work survives a closed tab, as long as nobody published in between
const draftKey = (market: string) => `zonal_edge_draft:${market}`
function readDraft(market: string, base: number): Plan | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(market)) || 'null')
    return d && d.base === base ? { ...EMPTY, ...d.plan } : null
  } catch {
    return null
  }
}

const DRAWING: Record<ChartDrawing['type'], string> = {
  line: 'Trend line',
  arrow: 'Arrow',
  hline: 'Horizontal line',
  zone: 'Box',
  fib: 'Fibonacci levels',
  text: 'Text',
}
const PHRASES = [
  ['Liquidity sweep', 'Price took liquidity below the last swing low and came back.'],
  ['Strong rejection', 'Sellers rejected this area with strong candles.'],
  ['Structure break', 'Price broke the last high, so structure turned up.'],
  ['Wait for retest', 'Wait for price to come back and test the zone.'],
]
const BIASES: { key: Bias; name: string }[] = [
  { key: 'bullish', name: 'Bullish' },
  { key: 'neutral', name: 'Neutral' },
  { key: 'bearish', name: 'Bearish' },
]
const biasName = (b: Bias) => BIASES.find((q) => q.key === b)?.name ?? b

function describe(next: Plan, live: Plan): string[] {
  const out: string[] = []
  for (const z of next.levels) {
    const old = live.levels.find((q) => q.id === z.id)
    if (!old) out.push(`New: ${LEVEL[z.type].name} ${rangeText(z)}`)
    else if (old.from !== z.from || old.to !== z.to) out.push(`Moved: ${LEVEL[z.type].name} ${rangeText(z)}`)
  }
  for (const z of live.levels) if (!next.levels.some((q) => q.id === z.id)) out.push(`Removed: ${LEVEL[z.type].name} ${rangeText(z)}`)
  const name = (d: ChartDrawing) => `${DRAWING[d.type]}${d.label || d.text ? ` “${d.label || d.text}”` : ''}`
  for (const d of next.drawings) {
    const old = live.drawings.find((q) => q.id === d.id)
    if (!old) out.push(`New drawing: ${name(d)}`)
    else if (!same(old, d)) out.push(`Changed drawing: ${name(d)}`)
  }
  for (const d of live.drawings) if (!next.drawings.some((q) => q.id === d.id)) out.push(`Removed drawing: ${name(d)}`)
  if (next.invalidation !== live.invalidation) out.push(next.invalidation ? `Invalidation is now ${px(next.invalidation)}` : 'Invalidation removed')
  if (next.bias !== live.bias) out.push(`View is now ${biasName(next.bias)}`)
  if (next.line !== live.line) out.push(next.line ? `First line: ${next.line}` : 'First line removed')
  if (next.notes !== live.notes) out.push(next.notes ? 'Explanation updated' : 'Explanation removed')
  return out
}

function warnings(p: Plan, price: number | null): string[] {
  const out: string[] = []
  for (const z of p.levels) {
    if (!(z.from > 0 && z.to > 0)) out.push(`${LEVEL[z.type].name} has an empty price. Members will not see it.`)
    else if (price && (Math.abs(z.from - price) > price * 0.03 || Math.abs(z.to - price) > price * 0.03))
      out.push(`${LEVEL[z.type].name} ${rangeText(z)} is far from the current price. Check for a typing mistake.`)
  }
  if (price && p.invalidation) {
    if (Math.abs(p.invalidation - price) > price * 0.05) out.push('Invalidation is far from the current price. Check for a typing mistake.')
    else if (p.bias === 'bullish' && p.invalidation > price) out.push('Invalidation is above the price, but the view is bullish.')
    else if (p.bias === 'bearish' && p.invalidation < price) out.push('Invalidation is below the price, but the view is bearish.')
  }
  return out
}

/** "bull 24100 24150, inv 24060" typed in one go. */
function parseQuick(text: string, levels: ChartLevel[]): { levels: ChartLevel[]; invalidation: number | null; count: number } | string {
  const next = [...levels]
  let invalidation: number | null = null
  let count = 0
  for (const part of text.split(/[,;\n]+/).map((t) => t.trim().toLowerCase()).filter(Boolean)) {
    const m = /^(bull|bear|liq|inv)[a-z]*\s+(\d+(?:\.\d+)?)(?:\s*(?:-|–|to|\s)\s*(\d+(?:\.\d+)?))?$/.exec(part)
    if (!m || (m[1] !== 'inv' && !m[3])) return `Could not read “${part}”. Try: bull 24100 24150`
    if (m[1] === 'inv') invalidation = Number(m[2])
    else {
      const type = m[1] as LevelType
      const z = { id: `z${Date.now()}${count}`, type, from: Math.min(+m[2], +m[3]), to: Math.max(+m[2], +m[3]) }
      if (next.filter((q) => q.type === type).length >= MAX_ZONES[type]) {
        if (type !== 'liq') return `You can have ${MAX_ZONES[type]} ${LEVEL[type].short.toLowerCase()} zones. Remove one first.`
        next.splice(next.findIndex((q) => q.type === 'liq'), 1)
      }
      next.push(z)
    }
    count++
  }
  return { levels: next, invalidation, count }
}

const ORDER: Record<LevelType, number> = { bear: 0, liq: 1, bull: 2 }
const TABS = ['Levels', 'View', 'Explanation'] as const

/** Admin and editor page: mark zones on the chart, write the view, review, publish. */
export default function Create() {
  const { profile } = useAuth()
  const { market, setMarket } = useMarket()
  const { data, ready } = useLiveMarket(market)

  const [plan, setPlan] = useState<Plan>(() => livePlan(data))
  const [past, setPast] = useState<Plan[]>([])
  const [future, setFuture] = useState<Plan[]>([])
  const [quote, setQuote] = useState<LiveQuote | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Levels')
  const [quick, setQuick] = useState('')
  const [quickError, setQuickError] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [sweep, setSweep] = useState(0)
  const [view, setView] = useState<{ timeframe: Timeframe; range: RangeKey } | null>(null)

  const planRef = useRef(plan)
  planRef.current = plan
  const typing = useRef('')
  const base = useRef({ market: '', updated: -1, plan: EMPTY })

  const live = livePlan(data)
  const changes = describe(plan, live)
  const dirty = changes.length > 0
  const price = quote?.q.ltp ?? null

  // Load the published plan, and follow it when someone else publishes
  useEffect(() => {
    if (!ready) return
    const b = base.current
    if (b.market === market && b.updated === data.lastUpdated) return
    const now = livePlan(data)
    const switched = b.market !== market
    const edited = !switched && !same(planRef.current, b.plan) && !same(planRef.current, now)
    base.current = { market, updated: data.lastUpdated, plan: now }
    if (edited) {
      toast.warning('Someone published new levels. Your changes are still here, check them before you publish.', { duration: 8000 })
      return
    }
    const draft = switched ? readDraft(market, data.lastUpdated) : null
    if (draft && !same(draft, now)) toast.info('Your unpublished changes are back.')
    setPlan(draft || now)
    setPast([])
    setFuture([])
    if (switched) setView(null)
  }, [ready, market, data])

  useEffect(() => {
    const b = base.current
    if (b.market !== market) return
    if (same(plan, b.plan)) localStorage.removeItem(draftKey(market))
    else localStorage.setItem(draftKey(market), JSON.stringify({ base: b.updated, plan }))
  }, [plan, market])

  useEffect(() => setQuote(null), [market])

  // ---------------------------------------------------------------- editing
  /** Keep an undo step. Typing in one field counts as one step. */
  const begin = (field = '') => {
    if (field && typing.current === field) return
    typing.current = field
    const snapshot = planRef.current
    setPast((p) => [...p.slice(-60), snapshot])
    setFuture([])
  }
  const edit = (patch: Partial<Plan>, field = '') => {
    begin(field)
    setPlan((p) => ({ ...p, ...patch }))
  }
  const undo = () => {
    if (!past.length) return
    typing.current = ''
    setFuture((f) => [...f, plan])
    setPlan(past[past.length - 1])
    setPast((p) => p.slice(0, -1))
  }
  const redo = () => {
    if (!future.length) return
    typing.current = ''
    setPast((p) => [...p, plan])
    setPlan(future[future.length - 1])
    setFuture((f) => f.slice(0, -1))
  }
  const setZone = (id: string, patch: Partial<ChartLevel>, field: string) =>
    edit({ levels: plan.levels.map((z) => (z.id === id ? { ...z, ...patch } : z)) }, id + field)

  const addQuick = () => {
    if (!quick.trim()) return
    const r = parseQuick(quick, plan.levels)
    if (typeof r === 'string') return setQuickError(r)
    edit({ levels: r.levels, ...(r.invalidation === null ? {} : { invalidation: r.invalidation }) })
    setQuick('')
    toast.success(r.count === 1 ? '1 level added' : `${r.count} levels added`)
  }

  const bulls = plan.levels.filter((z) => z.type === 'bull' && hi(z) > 0)
  const bears = plan.levels.filter((z) => z.type === 'bear' && lo(z) > 0)
  const suggestion =
    plan.bias === 'neutral'
      ? 'Wait for a clear break of either zone'
      : plan.bias === 'bullish'
        ? bulls.length
          ? `Bullish above ${px(Math.max(...bulls.map(hi)))}`
          : ''
        : bears.length
          ? `Bearish below ${px(Math.min(...bears.map(lo)))}`
          : ''

  // ---------------------------------------------------------------- publish
  const publish = async () => {
    setSaving(true)
    const author = profile?.full_name || profile?.email?.split('@')[0] || 'Zonal Edge'
    const role = profile?.role === 'editor' || profile?.role === 'analyst' ? 'Editor' : 'Admin'
    const at = `${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST`
    const none = { from: 0, to: 0 }
    const zones = (type: LevelType) => plan.levels.filter((z) => z.type === type && lo(z) > 0).map((z) => ({ from: lo(z), to: hi(z) }))
    const bull = zones('bull')
    const bear = zones('bear')
    const line = plan.line.trim()
    const notes = plan.notes.trim()
    try {
      const saved = await broadcastSyncService.broadcastMarketUpdate(
        market,
        {
          bias: plan.bias,
          summary: line || notes || `${market} levels updated`,
          biasStatement: line,
          invalidationLevel: plan.invalidation,
          supportZone: bull[0] || none,
          resistanceZone: bear[0] || none,
          bullishZone: bull[0] || none,
          bullishZone2: bull[1] || none,
          bullishZone3: bull[2] || none,
          bullishZones: bull,
          bearishZone: bear[0] || none,
          bearishZone2: bear[1] || none,
          bearishZone3: bear[2] || none,
          bearishZones: bear,
          liquidityZone: zones('liq')[0] || none,
          notes,
          drawings: plan.drawings,
          chartTimeframe: view?.timeframe || data.chartTimeframe || '15m',
          chartRange: view?.range || data.chartRange || '1W',
          publishedAtFormatted: at,
          updatedBy: `${author} (${role})`,
          publishedByRole: role,
        },
        `${author} (${role})`
      )
      const next = livePlan(saved)
      base.current = { market, updated: saved.lastUpdated, plan: next }
      setPlan(next)
      setPast([])
      setFuture([])
      setReviewing(false)
      setSweep((n) => n + 1)
      toast.success('Published. Members see it now.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not publish. Please try again.')
      setSaving(false)
      return
    }
    setSaving(false)

    // Keep a copy in the analysis archive. Members already have the levels, so a failure here is not shown.
    try {
      const row = (await analysisService.getMarkets())?.find((m: { symbol: string }) => market.startsWith(m.symbol))
      if (!row || !profile) return
      const archive = (list: typeof bull, zone_type: 'support' | 'resistance', direction: 'bullish' | 'bearish', name: string) =>
        list.map((z, i) => ({ zone_type, direction, price_from: z.from, price_to: z.to, label: `${name} ${i + 1}` }))
      await analysisService.createAnalysis(
        {
          market_id: row.id,
          title: `${market} Analysis - ${at}`,
          analysis_date: new Date().toISOString().split('T')[0],
          overall_bias: plan.bias,
          invalidation_level: plan.invalidation,
          detailed_notes: notes,
          summary: line,
          status: 'published',
          visibility: 'free',
          author_id: profile.id,
          custom_drawings: plan.drawings,
        },
        [...archive(bull, 'support', 'bullish', 'Bullish Zone'), ...archive(bear, 'resistance', 'bearish', 'Bearish Zone')]
      )
    } catch (err) {
      console.warn('Could not archive the analysis', err)
    }
  }

  // ---------------------------------------------------------------- page
  const warns = warnings(plan, price)
  const sorted = [...plan.levels].sort((a, b) => ORDER[a.type] - ORDER[b.type])
  const words = plan.notes.trim() ? plan.notes.trim().split(/\s+/).length : 0
  const gap = plan.invalidation && price ? `${px(Math.round(Math.abs(plan.invalidation - price)))} points ${plan.invalidation > price ? 'above' : 'below'} price` : ''
  const hide = (t: (typeof TABS)[number]) => (tab === t ? '' : 'max-lg:hidden')
  const rowGrid = 'grid grid-cols-[84px_1fr_1fr_44px] items-center gap-1.5 py-[5px] lg:grid-cols-[92px_1fr_1fr_36px]'

  return (
    <div className="lg:grid lg:min-h-[calc(100vh-60px)] lg:grid-cols-[minmax(0,1fr)_396px] lg:-mb-8">
      <h1 className="sr-only">Mark levels</h1>
      {/* On a phone the publish bar takes the place of the tabs while there are changes */}
      {dirty && <style>{'@media (max-width:1023px){#ze-tabs{display:none}}'}</style>}

      <section aria-label="Chart" className="min-w-0">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 lg:gap-4 lg:py-3">
          <div className="ze-seg" role="group" aria-label="Market">
            {(['NIFTY 50', 'SENSEX'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={market === m} className={market === m ? 'on' : ''} onClick={() => setMarket(m)}>
                {m}
              </button>
            ))}
          </div>
          <span className="lg:hidden">
            <PriceNow quote={quote} size="md" change={false} />
          </span>
          <span className="max-lg:hidden">
            <PriceNow quote={quote} size="md" />
          </span>
        </div>
        <LiveChart
          symbol={market}
          defaultTimeframe={data.chartTimeframe || '15m'}
          defaultRange={data.chartRange || '1W'}
          levels={plan.levels}
          invalidation={plan.invalidation || null}
          drawings={plan.drawings}
          hot={hot}
          onQuote={(q, dir) => setQuote({ q, dir })}
          onViewChange={setView}
          sweepKey={sweep}
          plotClass="h-[350px] md:h-[480px] lg:h-[calc(100vh-240px)] lg:min-h-[480px]"
          className="!rounded-none !border-x-0 lg:!border-b-0"
          editing={{
            onBegin: () => begin(),
            onLevels: (next) => setPlan((p) => ({ ...p, levels: next })),
            onInvalidation: (v) => setPlan((p) => ({ ...p, invalidation: v })),
            onDrawings: (next) => setPlan((p) => ({ ...p, drawings: next })),
            onUndo: undo,
            onRedo: redo,
            canUndo: past.length > 0,
            canRedo: future.length > 0,
          }}
        />
      </section>

      <aside aria-label="Today's plan" className="flex flex-col border-[#1D1930] lg:border-l">
        <div className="ze-seg mx-3.5 mt-2.5 !flex lg:!hidden" role="tablist">
          {TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={`flex-1 ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>

        <section className={`p-3.5 lg:border-b lg:border-[#1D1930] lg:px-[18px] lg:py-4 ${hide('Levels')}`}>
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold">Levels</h2>
            <span className="text-xs text-[#8F89AE]">From and to, in points</span>
          </div>
          <div className="mt-2">
            {sorted.map((z) => (
              <div key={z.id} className={`${rowGrid} ze-rise`} onPointerEnter={() => setHot(z.id)} onPointerLeave={() => setHot(null)}>
                <span className={`text-[13px] font-bold ${LEVEL[z.type].text}`}>{levelName(plan.levels, z, true)}</span>
                {(['from', 'to'] as const).map((k) => (
                  <input
                    key={k}
                    type="number"
                    inputMode="decimal"
                    step={5}
                    className="ze-in !px-2.5"
                    aria-label={`${levelName(plan.levels, z)} ${k}`}
                    value={z[k] || ''}
                    onChange={(e) => setZone(z.id, { [k]: num(e.target.value) }, k)}
                  />
                ))}
                <button
                  type="button"
                  className="ze-tb !px-0"
                  aria-label={`Remove ${levelName(plan.levels, z)}`}
                  onClick={() => edit({ levels: plan.levels.filter((q) => q.id !== z.id) })}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            {!sorted.length && <p className="py-2 text-sm text-[#A9A4C4]">No zones yet. Pick Bullish or Bearish above the chart, then drag on the chart.</p>}
            <div className={rowGrid}>
              <span className="text-[13px] font-bold c-inv">Invalidation</span>
              <input
                type="number"
                inputMode="decimal"
                step={5}
                className="ze-in !px-2.5"
                aria-label="Invalidation level"
                value={plan.invalidation || ''}
                onChange={(e) => edit({ invalidation: num(e.target.value) }, 'inv')}
              />
              <span className="col-span-2 text-xs text-[#8F89AE]">{gap}</span>
            </div>
          </div>
          <label className="mt-3 block">
            <span className="text-[13px] font-semibold text-[#A9A4C4]">Type them fast</span>
            <span className="mt-1.5 flex gap-1.5">
              <input
                className="ze-in"
                placeholder="bull 24100 24150, inv 24060"
                enterKeyHint="done"
                value={quick}
                onChange={(e) => {
                  setQuick(e.target.value)
                  setQuickError('')
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  addQuick()
                }}
              />
              <button type="button" className="ze-btn ze-sec !min-h-0" disabled={!quick.trim()} onClick={addQuick}>
                Add
              </button>
            </span>
          </label>
          <div className="mt-1 flex items-start justify-between gap-3">
            <p className={`pt-1 text-xs ${quickError ? 'c-inv' : 'text-[#8F89AE]'}`}>{quickError || 'Start each one with bull, bear, liq or inv.'}</p>
            {!same(plan, EMPTY) && (
              <button type="button" className="ze-tb !px-1" onClick={() => edit(EMPTY)}>
                Clear all
              </button>
            )}
          </div>
        </section>

        <section className={`p-3.5 lg:border-b lg:border-[#1D1930] lg:px-[18px] lg:py-4 ${hide('View')}`}>
          <h2 className="text-[15px] font-bold">Today's view</h2>
          <div className="ze-seg mt-2.5 !flex" role="group" aria-label="View">
            {BIASES.map((b) => (
              <button key={b.key} type="button" aria-pressed={plan.bias === b.key} className={`flex-1 ${plan.bias === b.key ? 'on' : ''}`} onClick={() => edit({ bias: b.key })}>
                {b.name}
              </button>
            ))}
          </div>
          <label className="mt-2.5 block">
            <span className="text-[13px] font-semibold text-[#A9A4C4]">One line members see first</span>
            <input className="ze-in mt-1.5" maxLength={100} value={plan.line} onChange={(e) => edit({ line: e.target.value }, 'line')} />
          </label>
          {suggestion && suggestion !== plan.line && (
            <button type="button" className="ze-chip mt-2" onClick={() => edit({ line: suggestion })}>
              Use: {suggestion}
            </button>
          )}
        </section>

        <section className={`p-3.5 lg:border-b lg:border-[#1D1930] lg:px-[18px] lg:py-4 ${hide('Explanation')}`}>
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold">Explanation</h2>
            <span className="text-xs text-[#8F89AE]">
              {words} {words === 1 ? 'word' : 'words'}
            </span>
          </div>
          <textarea
            className="ze-in mt-2.5 resize-y !py-2.5 !font-medium leading-relaxed"
            aria-label="Explanation"
            rows={6}
            maxLength={2000}
            placeholder="Why these levels? Write it the way you would explain it to a friend."
            value={plan.notes}
            onChange={(e) => edit({ notes: e.target.value }, 'notes')}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PHRASES.map(([name, text]) => (
              <button key={name} type="button" className="ze-chip" onClick={() => edit({ notes: `${plan.notes.trim()} ${text}`.trim() })}>
                + {name}
              </button>
            ))}
          </div>
        </section>

        <div
          className={`z-40 mt-auto flex items-center gap-2.5 border-t border-[#231F38] bg-[#0D0B17] px-3.5 py-3 lg:sticky lg:bottom-0 lg:px-[18px] max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:pb-[calc(12px+env(safe-area-inset-bottom))] ${
            dirty ? '' : 'max-lg:hidden'
          }`}
        >
          <div className="mr-auto">
            <strong className="block text-sm">
              {dirty ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'} not published` : data.published ? 'Live for members' : 'Nothing published yet'}
            </strong>
            <span className="text-xs text-[#8F89AE]">{dirty ? (data.published ? 'Members see the old plan' : 'Members see nothing yet') : 'Nothing to publish'}</span>
          </div>
          <button type="button" className={`ze-btn ze-pri ${dirty ? 'ze-ready' : ''}`} disabled={!dirty} onClick={() => setReviewing(true)}>
            Review and publish
          </button>
        </div>
      </aside>

      {reviewing && (
        <div className="ze-overlay ze-fade" onClick={() => !saving && setReviewing(false)} onKeyDown={(e) => e.key === 'Escape' && !saving && setReviewing(false)}>
          <div role="dialog" aria-modal="true" aria-label="Review and publish" className="ze-pop ze-popin max-h-[86vh] w-full max-w-[440px] overflow-auto p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-[19px] font-extrabold">Publish {market} to members?</h2>
            <ul className="mt-3">
              {changes.map((c) => (
                <li key={c} className="border-b border-[#231F38] py-2.5 text-sm">
                  {c}
                </li>
              ))}
              {view && view.timeframe !== (data.chartTimeframe || '15m') && <li className="border-b border-[#231F38] py-2.5 text-sm">Chart opens with {view.timeframe} candles</li>}
            </ul>
            <p className="mt-3 text-[13px] text-[#A9A4C4]">Zones and drawings go to members. Your indicators stay private.</p>
            {warns.map((w) => (
              <p key={w} className="mt-3 text-sm font-semibold c-inv">
                {w}
              </p>
            ))}
            <div className="mt-5 flex gap-2">
              <button type="button" className="ze-btn ze-sec flex-1" disabled={saving} onClick={() => setReviewing(false)}>
                Keep editing
              </button>
              <button type="button" autoFocus className="ze-btn ze-pri flex-1" disabled={saving} onClick={() => void publish()}>
                {saving && <Loader2 size={16} className="animate-spin" />}
                {saving ? 'Publishing' : 'Publish now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
