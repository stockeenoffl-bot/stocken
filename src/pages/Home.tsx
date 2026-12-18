import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Megaphone, X } from 'lucide-react'
import LiveChart from '@/components/charts/LiveChart'
import LevelLadder from '@/components/LevelLadder'
import PriceNow, { type LiveQuote } from '@/components/PriceNow'
import { useMarket } from '@/contexts/MarketContext'
import { useLiveMarket } from '@/hooks/useLiveMarket'
import { lakh, oiReading, useOiNow } from '@/hooks/useOiNow'
import { px, publishedLevels } from '@/lib/levels'
import { subscriptionService, type MySubscription } from '@/services/subscriptionService'

const SIDE = {
  bullish: { tag: 't-bull', name: 'Bullish' },
  bearish: { tag: 't-bear', name: 'Bearish' },
  neutral: { tag: 't-side', name: 'Neutral' },
}

const when = (t: number) => {
  const d = new Date(t)
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`
}

/** Member home: the day's plan on a live chart. Everything shown here was published by the admin. */
export default function Home() {
  const { market, setMarket } = useMarket()
  const { data, alert, justUpdated, ready } = useLiveMarket(market)
  const { levels, invalidation } = publishedLevels(data)
  const oi = useOiNow(market)

  const [quote, setQuote] = useState<LiveQuote | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  const [closed, setClosed] = useState<string | null>(null)
  const [plan, setPlan] = useState<MySubscription | null>(null)
  useEffect(() => {
    subscriptionService.getMySubscription().then(setPlan).catch(() => undefined)
  }, [])
  useEffect(() => {
    setQuote(null)
    setHot(null)
  }, [market])

  const published = Boolean(data.published)
  const side = SIDE[data.bias] || SIDE.neutral
  const fresh = published && new Date(data.lastUpdated).toDateString() === new Date().toDateString()
  const price = quote?.q.ltp ?? null
  const note = data.notes || ''
  const line = data.biasStatement || (data.summary !== note ? data.summary : '')
  const ending = plan && !plan.has_no_plan && plan.days_remaining > 0 && plan.days_remaining <= 7
  const reading = oi && oiReading(oi)

  return (
    <div>
      <h1 className="sr-only">Today's levels</h1>

      {alert && alert.active && alert.id !== closed && (
        <div role="alert" className={`ze-rise flex items-start gap-3 px-3.5 py-3 lg:px-5 ${alert.severity === 'alert' ? 'bg-[#351726]' : alert.severity === 'warning' ? 'bg-[#33240F]' : 'bg-[#1D1836]'}`}>
          <Megaphone size={18} className={`mt-0.5 flex-none ${alert.severity === 'alert' ? 'c-bear' : alert.severity === 'warning' ? 'c-inv' : 'text-[#BBAAFF]'}`} />
          <p className="min-w-0 flex-1 text-sm">
            <strong>{alert.title}</strong> <span className="text-[#DAD6EA]">{alert.message}</span>
          </p>
          <button type="button" aria-label="Close this message" className="ze-tb -my-1" onClick={() => setClosed(alert.id)}>
            <X size={17} />
          </button>
        </div>
      )}
      {ending && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 bg-[#33240F] px-3.5 py-1 text-sm lg:px-5">
          <span>
            Your plan ends in {plan.days_remaining} {plan.days_remaining === 1 ? 'day' : 'days'}.
          </span>
          <Link to="/app/subscription" className="inline-flex min-h-[40px] items-center font-bold c-inv">
            Renew now
          </Link>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-3.5 py-3 lg:px-5 lg:pb-0 lg:pt-3.5">
        <div className="ze-seg w-full lg:w-auto" role="group" aria-label="Market">
          {(['NIFTY 50', 'SENSEX'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={market === m} className={`flex-1 ${market === m ? 'on' : ''}`} onClick={() => setMarket(m)}>
              {m}
            </button>
          ))}
        </div>
        <PriceNow quote={quote} />
        {published ? (
          <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
            <span className={`ze-tag ${side.tag}`}>
              <span className={`ze-dot ${fresh ? 'ze-pulse' : ''}`} /> {side.name}
            </span>
            {line && <span className="font-semibold">{line}</span>}
            {justUpdated ? <span className="ze-tag t-vio ze-popin">Just updated</span> : !fresh && <span className="ze-tag t-mute">From {when(data.lastUpdated)}</span>}
          </div>
        ) : (
          <span className="text-sm text-[#A9A4C4] lg:ml-auto">{ready ? `${market} levels are not published yet. They appear here by themselves.` : 'Loading the latest levels'}</span>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_330px] lg:gap-3.5 lg:px-5 lg:pt-3.5">
        <LiveChart
          symbol={market}
          defaultTimeframe={data.chartTimeframe || '15m'}
          defaultRange={data.chartRange || '1W'}
          levels={levels}
          invalidation={invalidation}
          drawings={published ? data.drawings : undefined}
          hot={hot}
          onQuote={(q, dir) => setQuote({ q, dir })}
          className="max-lg:rounded-none max-lg:border-x-0"
        />

        <aside className="flex flex-col gap-3 px-3.5 lg:gap-3.5 lg:px-0">
          {levels.length + (invalidation ? 1 : 0) > 0 && (
            <section className="ze-card ze-rise px-2 pb-2 pt-3.5" style={{ animationDelay: '70ms' }}>
              <div className="flex items-center justify-between px-3 pb-2">
                <h2 className="text-[15px] font-bold">Where price stands</h2>
                <span className="text-xs text-[#8F89AE]">Tap to highlight</span>
              </div>
              <LevelLadder levels={levels} invalidation={invalidation} price={price} hot={hot} onHot={setHot} />
            </section>
          )}
          <section className="ze-card ze-rise flex-1 px-5 py-4" style={{ animationDelay: '140ms' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">Why these levels</h2>
              {published && <span className="text-xs text-[#8F89AE]">{when(data.lastUpdated)}</span>}
            </div>
            <p className="mt-2.5 whitespace-pre-wrap text-sm leading-[1.65] text-[#D3CFE6]">
              {published ? note || line || 'No explanation was added this time.' : "Today's explanation shows here once the levels are published."}
            </p>
          </section>
        </aside>

        {(invalidation || (oi && reading)) && (
          <div className="grid gap-3 px-3.5 lg:col-span-2 lg:gap-3.5 lg:px-0 lg:[grid-template-columns:repeat(auto-fit,minmax(380px,1fr))]">
            {invalidation && (
              <section className="ze-card ze-rise p-5" style={{ animationDelay: '210ms' }}>
                <p className="text-base font-extrabold c-inv">If price breaks {px(invalidation)}</p>
                <p className="mt-1 text-sm text-[#A9A4C4]">
                  The {data.bias === 'neutral' ? '' : `${data.bias} `}view no longer holds. Step back and wait for the next update.
                </p>
              </section>
            )}
            {oi && reading && (
              <section className="ze-card ze-rise p-5" style={{ animationDelay: '280ms' }}>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold">Open interest</h2>
                  <Link to="/app/oi" className="-my-2.5 inline-flex min-h-[44px] items-center text-sm font-bold text-[#A996FF] hover:text-[#C9BDFF]">
                    Open OI data
                  </Link>
                </div>
                <p className="mt-1 text-sm">
                  <strong className={reading.cls}>{reading.head}.</strong> <span className="text-[#A9A4C4]">{reading.text}</span>
                </p>
                <div className="mt-3.5 flex h-2.5 gap-1" aria-hidden="true">
                  <span className="ze-gr rounded-l-[5px] rounded-r-[2px] bg-[#FF6680]" style={{ flex: Math.max(1, Math.abs(oi.call)) }} />
                  <span className="ze-gl rounded-l-[2px] rounded-r-[5px] bg-[#2BD9A8]" style={{ flex: Math.max(1, Math.abs(oi.put)) }} />
                </div>
                <div className="mt-2 flex justify-between text-[13px] font-bold">
                  <span className="c-bear">Calls {lakh(oi.call)}</span>
                  <span className="text-xs font-medium text-[#8F89AE]">
                    {oi.date}, {oi.time.slice(0, 5)}
                  </span>
                  <span className="c-bull">Puts {lakh(oi.put)}</span>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
      <p className="px-3.5 pt-4 text-xs text-[#8F89AE] lg:px-5">For education only, not investment advice.</p>
    </div>
  )
}
