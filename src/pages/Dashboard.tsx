import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import PriceNow from '@/components/PriceNow'
import { PageBody } from '@/components/layout/DashboardLayout'
import { useAuth } from '@/contexts/AuthContext'
import { useMarket } from '@/contexts/MarketContext'
import { useLiveMarket } from '@/hooks/useLiveMarket'
import { useLiveQuotes } from '@/hooks/useLiveQuotes'
import { LEVEL, hi, lo, publishedLevels } from '@/lib/levels'
import { broadcastSyncService, type FlashAlert } from '@/services/broadcastSyncService'
import { couponService, periodLabel, type Coupon } from '@/services/couponService'
import { marketDataService } from '@/services/marketDataService'
import { paymentService, whatsappLink } from '@/services/paymentService'
import { errMsg, subscriptionService, type AdminSubscriber, type PaymentRow } from '@/services/subscriptionService'

type Index = 'NIFTY 50' | 'SENSEX'

const isToday = (t: number) => new Date(t).toDateString() === new Date().toDateString()
const clock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const day = (t: number | string) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const rupees = (v: number | string) => `₹${Number(v).toLocaleString('en-IN')}`
function ago(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'Just now'
  if (min < 60) return `${min} min ago`
  if (min < 1440) return `${Math.round(min / 60)} hr ago`
  return day(iso)
}

function MarketCard({ name, delay }: { name: Index; delay: number }) {
  const { setMarket } = useMarket()
  const { data, ready } = useLiveMarket(name)
  const symbols = useMemo(() => [name], [name])
  const { quotes, dirs } = useLiveQuotes(symbols)
  const quote = quotes[name] ? { q: quotes[name], dir: dirs[name] || ('flat' as const) } : null
  const [closes, setCloses] = useState<number[]>([])
  useEffect(() => {
    let alive = true
    marketDataService
      .getCandles(name, '15m', '1W')
      .then((c) => alive && setCloses(c.slice(-90).map((x) => x.close)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [name])

  const { levels, invalidation } = publishedLevels(data)
  const fresh = Boolean(data.published) && isToday(data.lastUpdated)
  const line = quote && closes.length ? [...closes.slice(0, -1), quote.q.ltp] : closes
  const middle = line[line.length - 1] || 0
  const near = [...levels.flatMap((z) => [z.from, z.to]), invalidation ?? 0].filter((p) => Math.abs(p - middle) < middle * 0.012)
  const top = Math.max(...line, ...near)
  const bottom = Math.min(...line, ...near)
  const y = (p: number) => 3 + ((top - p) / (top - bottom || 1)) * 84

  return (
    <section className="ze-card ze-rise px-5 py-[18px]" style={{ animationDelay: `${delay}ms` }}>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{name}</h2>
        <span className={`ze-tag ${fresh ? 't-bull' : 't-side'}`}>
          <span className={`ze-dot ${fresh ? 'ze-pulse' : ''}`} />
          {fresh ? 'Live' : data.published ? 'Not updated today' : ready ? 'Nothing published' : 'Loading'}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3">
        <PriceNow quote={quote} />
        {data.published && data.biasStatement && (
          <span className={`font-bold ${data.bias === 'bullish' ? 'c-bull' : data.bias === 'bearish' ? 'c-bear' : 'c-inv'}`}>{data.biasStatement}</span>
        )}
      </div>
      <div className="mt-2.5 h-[90px]">
        {line.length > 1 && (
          <svg className="ze-wipe0 block h-full w-full overflow-hidden" viewBox="0 0 400 90" preserveAspectRatio="none" role="img" aria-label={`${name} price line with the marked zones`}>
            {levels.map((z) => (
              <rect key={z.id} x="0" width="400" y={y(hi(z))} height={Math.max(1, y(lo(z)) - y(hi(z)))} fill={LEVEL[z.type].color} opacity=".16" />
            ))}
            <polyline
              points={line.map((v, i) => `${((i / (line.length - 1)) * 400).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
              fill="none"
              stroke="#A996FF"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
      </div>
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] text-[#A9A4C4]">
          {data.published ? (fresh ? `Published today, ${clock(data.lastUpdated)}` : `Last published ${day(data.lastUpdated)}, ${clock(data.lastUpdated)}`) : ready ? 'Members see nothing yet' : ''}
        </span>
        <Link to="/create" onClick={() => setMarket(name)} className={`ze-btn ${fresh ? 'ze-sec' : 'ze-pri ze-ready'}`}>
          {fresh ? 'Edit levels' : 'Mark levels'}
        </Link>
      </div>
    </section>
  )
}

function Payments({ rows, onDone }: { rows: PaymentRow[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, { row: PaymentRow; until: string }>>({})
  const list = [...Object.values(done).map((d) => d.row), ...rows.filter((r) => !done[r.id])]

  const approve = async (p: PaymentRow) => {
    setBusy(p.id)
    try {
      const until = await paymentService.approve(p.id)
      setDone((d) => ({ ...d, [p.id]: { row: p, until } }))
      toast.success(`${p.profiles?.full_name || 'The member'} is active until ${day(until)}.`)
    } catch (err) {
      toast.error(errMsg(err))
    } finally {
      setBusy(null)
      onDone()
    }
  }
  const openProof = async (path: string) => {
    // Open the tab right away: browsers block pop-ups opened after a network call
    const tab = window.open('', '_blank')
    try {
      const url = await paymentService.getProofUrl(path)
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else toast.error('Allow pop-ups to view the screenshot.')
    } catch (err) {
      tab?.close()
      toast.error('Could not open the screenshot: ' + errMsg(err))
    }
  }

  return (
    <section className="ze-card ze-rise lg:col-span-2" style={{ animationDelay: '210ms' }}>
      <div className="flex items-center justify-between px-4 pb-3 pt-4 lg:px-5">
        <h2 className="text-base font-bold">Payments to check</h2>
        <span className={`ze-tag ${rows.length ? 't-side' : 't-bull'}`}>{rows.length ? `${rows.length} waiting` : 'All checked'}</span>
      </div>
      {!list.length && <p className="border-t border-[#1D1930] px-4 py-5 text-sm text-[#A9A4C4] lg:px-5">New payments show up here as soon as a member sends them.</p>}
      {list.map((p) => {
        const ok = done[p.id]
        const hello =
          ok &&
          whatsappLink(
            p.profiles?.phone,
            `Hi ${p.profiles?.full_name || ''}, welcome to Zonal Edge! Your ${p.metadata?.plan_name || 'plan'} is active until ${day(ok.until)}. Sign in with ${p.profiles?.email} at ${window.location.origin}/login`
          )
        return (
          <div
            key={p.id}
            className="grid grid-cols-[1fr_auto] items-center gap-3 border-t border-[#1D1930] px-4 py-3.5 text-sm transition-colors hover:bg-[#141122] lg:grid-cols-[1.3fr_1.2fr_1.1fr_330px] lg:px-5 lg:py-3"
          >
            <div className="min-w-0">
              <strong className="block truncate">{p.profiles?.full_name || 'New member'}</strong>
              <span className="block truncate text-[13px] text-[#8F89AE]">{p.profiles?.phone || p.profiles?.email}</span>
            </div>
            <div className="text-right lg:text-left">
              <strong>{rupees(p.amount)}</strong>
              <span className="block text-[13px] text-[#8F89AE]">
                {(p.metadata?.plan_name || 'Plan').replace(' Subscription', '')}
                {p.metadata?.coupon_code && `, code ${p.metadata.coupon_code}`}
              </span>
            </div>
            <div className="col-span-2 lg:col-span-1">
              <span className="break-all font-semibold">UTR {p.metadata?.reference || 'not given'}</span>
              <span className="block text-[13px] text-[#8F89AE]">{ago(p.created_at)}</span>
            </div>
            {ok ? (
              <div className="ze-popin col-span-2 flex flex-wrap items-center gap-2 lg:col-span-1 lg:justify-end">
                <span className="ze-tag t-bull">Active until {day(ok.until)}</span>
                {hello && (
                  <a href={hello} target="_blank" rel="noopener noreferrer" className="ze-btn ze-sec">
                    Send welcome
                  </a>
                )}
              </div>
            ) : (
              <div className="col-span-2 grid grid-cols-[1fr_1fr_1.4fr] gap-2 lg:col-span-1 lg:flex lg:justify-end">
                <button type="button" className="ze-btn ze-sec !px-3" disabled={!p.proof_path} onClick={() => void openProof(p.proof_path!)}>
                  Screenshot
                </button>
                <Link to="/subscriptions?tab=payments" className="ze-btn ze-sec !px-3">
                  Decline
                </Link>
                <button type="button" className="ze-btn ze-ok" disabled={busy !== null} onClick={() => void approve(p)}>
                  {busy === p.id && <Loader2 size={15} className="animate-spin" />} Approve
                </button>
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}

function Message() {
  const [alert, setAlert] = useState<FlashAlert | null>(() => broadcastSyncService.getUrgentAlert())
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [severity, setSeverity] = useState<FlashAlert['severity']>('info')
  const [busy, setBusy] = useState(false)
  useEffect(() => broadcastSyncService.subscribe(() => setAlert(broadcastSyncService.getUrgentAlert())), [])

  const run = async (job: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await job()
      toast.success(done)
      setTitle('')
      setText('')
    } catch (err) {
      toast.error(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ze-card ze-rise px-5 py-[18px] lg:col-span-2" style={{ animationDelay: '350ms' }}>
      <h2 className="text-base font-bold">Message to members</h2>
      {alert ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[#1D1836] px-3.5 py-3">
          <p className="min-w-0 flex-1 text-sm">
            <strong>{alert.title}</strong> {alert.message}
            <span className="block text-xs text-[#A9A4C4]">Members see this on top of Today since {clock(alert.timestamp)}. It goes away after 12 hours.</span>
          </p>
          <button type="button" className="ze-btn ze-sec" disabled={busy} onClick={() => void run(() => broadcastSyncService.clearUrgentAlert(), 'Message removed')}>
            Remove
          </button>
        </div>
      ) : (
        <form
          className="mt-3 grid gap-2.5 lg:grid-cols-[1fr_2fr_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => broadcastSyncService.broadcastUrgentAlert({ title: title.trim(), message: text.trim(), severity }), 'Sent. Members see it now.')
          }}
        >
          <input className="ze-in" aria-label="Title" placeholder="Title, for example RBI policy at 10 AM" required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="ze-in" aria-label="Message" placeholder="What should members know?" required maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
          <select className="ze-in" aria-label="Kind of message" value={severity} onChange={(e) => setSeverity(e.target.value as FlashAlert['severity'])}>
            <option value="info">Information</option>
            <option value="warning">Be careful</option>
            <option value="alert">Urgent</option>
          </select>
          <button type="submit" className="ze-btn ze-pri" disabled={busy || !title.trim() || !text.trim()}>
            {busy && <Loader2 size={15} className="animate-spin" />} Send
          </button>
        </form>
      )}
    </section>
  )
}

const couponGives = (c: Coupon) => {
  const plan = c.plan_slug ? ` ${c.plan_slug} plan` : ' any plan'
  if (c.kind === 'free') return `${periodLabel(c.access_period)} of free access`
  return `${c.kind === 'percent' ? `${c.value}%` : rupees(c.value)} off${plan}${c.access_period ? `, ${periodLabel(c.access_period)} of access` : ''}`
}

/** Admin home: what needs doing today. */
export default function Dashboard() {
  const { hasAdminAccess } = useAuth()
  const nifty = useLiveMarket('NIFTY 50')
  const sensex = useLiveMarket('SENSEX')
  const [payments, setPayments] = useState<PaymentRow[]>([])
  const [members, setMembers] = useState<AdminSubscriber[] | null>(null)
  const [coupons, setCoupons] = useState<Coupon[]>([])

  const load = useCallback(async () => {
    const [p, m, c] = await Promise.allSettled([subscriptionService.getAdminPayments('created'), subscriptionService.getAllSubscribers(), couponService.list()])
    if (p.status === 'fulfilled') setPayments(p.value.filter((r) => r.status === 'created'))
    if (m.status === 'fulfilled') setMembers(m.value)
    if (c.status === 'fulfilled') setCoupons(c.value)
  }, [])
  useEffect(() => {
    if (!hasAdminAccess) return
    void load()
    const id = setInterval(() => {
      if (!document.hidden) void load()
    }, 30000)
    return () => clearInterval(id)
  }, [hasAdminAccess, load])

  const clients = (members || []).filter((m) => m.role === 'user')
  const running = clients.filter((m) => m.subscription && ['active', 'trialing', 'cancelling'].includes(m.subscription.effective_status))
  const paid = running.filter((m) => m.subscription!.effective_status !== 'trialing' && Number(m.subscription!.price) > 0)
  const ending = running.filter((m) => m.subscription!.days_remaining <= 7).sort((a, b) => a.subscription!.days_remaining - b.subscription!.days_remaining)

  const unmarked = [
    ['NIFTY 50', nifty],
    ['SENSEX', sensex],
  ].filter(([, m]) => typeof m === 'object' && !(m.data.published && isToday(m.data.lastUpdated)))
  const weekend = [0, 6].includes(new Date().getDay())
  const todo = !(nifty.ready && sensex.ready) ? [] : [
    !weekend && unmarked.length ? `${unmarked.map(([n]) => n as string).join(' and ')} levels are not marked yet` : '',
    payments.length ? `${payments.length} ${payments.length === 1 ? 'payment needs' : 'payments need'} checking` : '',
  ].filter(Boolean)

  const stat = (label: string, value: number, cls = ''): ReactNode => (
    <div className="px-4 py-3.5 lg:px-5 lg:py-4">
      <div className="text-[13px] text-[#8F89AE]">{label}</div>
      <strong key={String(members === null)} className={`ze-popin inline-block text-[22px] font-extrabold ${cls}`}>
        {members ? value : '–'}
      </strong>
    </div>
  )

  return (
    <PageBody>
      <div className="grid gap-3 lg:grid-cols-2 lg:gap-3.5">
        <div className="ze-rise lg:col-span-2">
          <h1 className="text-2xl font-extrabold">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
          <p className="mt-0.5 text-sm text-[#A9A4C4]">{todo.length ? `${todo.join(', and ')}.` : weekend ? 'The market is closed today.' : nifty.ready ? 'Everything is done for now.' : 'Loading'}</p>
        </div>
        <MarketCard name="NIFTY 50" delay={70} />
        <MarketCard name="SENSEX" delay={140} />

        {hasAdminAccess && <Payments rows={payments} onDone={() => void load()} />}
        {hasAdminAccess && (
          <section
            aria-label="Members"
            className="ze-card ze-rise grid grid-cols-2 lg:col-span-2 lg:grid-cols-4 lg:divide-x lg:divide-[#231F38]"
            style={{ animationDelay: '280ms' }}
          >
            {stat('Members', clients.length)}
            {stat('On a paid plan', paid.length)}
            {stat('On free access', running.length - paid.length)}
            {stat('Ending this week', ending.length, ending.length ? 'c-inv' : '')}
          </section>
        )}
        <Message />

        {hasAdminAccess && (
          <>
            <section className="ze-card ze-rise px-5 py-[18px]" style={{ animationDelay: '420ms' }}>
              <h2 className="text-base font-bold">Plans ending soon</h2>
              {!ending.length && <p className="mt-2 text-sm text-[#A9A4C4]">{members ? 'No plan ends in the next 7 days.' : 'Loading'}</p>}
              {ending.slice(0, 6).map((m) => {
                const left = m.subscription!.days_remaining
                const when = left <= 0 ? 'Ends today' : left === 1 ? 'Ends in 1 day' : `Ends in ${left} days`
                const link = whatsappLink(
                  m.phone,
                  `Hi ${m.full_name || ''}, your Zonal Edge plan ends on ${day(m.subscription!.current_period_end)}. To keep getting the daily levels, renew at ${window.location.origin}/app/subscription`
                )
                return (
                  <div key={m.user_id} className="flex items-center justify-between gap-3 border-b border-[#1D1930] py-2.5 last:border-0">
                    <div className="min-w-0">
                      <strong className="block truncate text-sm">{m.full_name || m.email}</strong>
                      <span className="text-[13px] text-[#8F89AE]">{when}</span>
                    </div>
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer" className="ze-btn ze-sec">
                        Remind
                      </a>
                    ) : (
                      <span className="text-xs text-[#8F89AE]">No phone number</span>
                    )}
                  </div>
                )
              })}
            </section>
            <section className="ze-card ze-rise px-5 py-[18px]" style={{ animationDelay: '490ms' }}>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold">Coupon codes</h2>
                <Link to="/subscriptions?tab=coupons" className="-my-2.5 inline-flex min-h-[44px] items-center text-sm font-bold text-[#A996FF] hover:text-[#C9BDFF]">
                  Open
                </Link>
              </div>
              {!coupons.some((c) => c.active) && <p className="mt-2 text-sm text-[#A9A4C4]">No active codes.</p>}
              {coupons
                .filter((c) => c.active)
                .slice(0, 4)
                .map((c) => (
                  <div key={c.id} className="border-b border-[#1D1930] py-2.5 last:border-0">
                    <div className="flex justify-between text-sm">
                      <strong>{c.code}</strong>
                      <span className="text-[13px] text-[#A9A4C4]">{c.max_uses ? `${c.used} of ${c.max_uses} used` : `${c.used} used`}</span>
                    </div>
                    <span className="text-[13px] text-[#8F89AE]">{couponGives(c)}</span>
                    {c.max_uses && (
                      <div className="mt-2 h-1 rounded-full bg-[#231F38]">
                        <div className="ze-gl h-1 rounded-full bg-[#7C5CFF]" style={{ width: `${Math.min(100, (c.used / c.max_uses) * 100)}%` }} />
                      </div>
                    )}
                  </div>
                ))}
            </section>
          </>
        )}
      </div>
    </PageBody>
  )
}
