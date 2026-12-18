import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import SampleChart from '@/components/charts/SampleChart'
import Coil from '@/components/layout/Coil'
import { PublicFooter, PublicHeader } from '@/components/layout/PublicChrome'
import { COMPLIANCE_PLANS, MANUAL_PAYMENT } from '@/services/subscriptionService'

const wrap = 'mx-auto w-full max-w-[1200px] px-[18px] lg:px-7'
const section = `${wrap} scroll-mt-4 pt-[72px] lg:pt-[104px]`
const heading = 'lp-rv text-[clamp(28px,3.2vw,42px)] font-extrabold leading-[1.12] tracking-[-0.025em]'
const two = 'grid items-start gap-6 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16'

const TERMS = [
  ['c-bull', 'Bullish zone', 'Where buyers may step in.', 'Marked as a price range, such as 24,100 – 24,150'],
  ['c-bear', 'Bearish zone', 'Where sellers may step in.', 'Shown on the same chart, so you see the room in between'],
  ['c-liq', 'Bias and liquidity', 'Which side looks stronger, and where price may pause.', 'One clear line, such as “Bullish above 24,220”'],
  ['c-inv', 'Invalidation', 'The level where our view is wrong.', 'So you always know when to step back'],
]
// Example bars only, labelled as a sample on the page: [strike, calls, puts]
const STRIKES = [
  ['24,400', 92, 18], ['24,350', 61, 26], ['24,300', 70, 44], ['24,250', 48, 58], ['24,200', 30, 74], ['24,150', 22, 96], ['24,100', 14, 63],
] as const
const DAY = [
  ['Before the open', 'We study the structure', 'Market structure, liquidity and momentum, on every timeframe.'],
  ['At the open', 'Your levels are ready', 'Zones, bias and invalidation appear on your live chart.'],
  ['Through the day', 'You plan with clarity', 'See how far price is from each level, and get updates as they change.'],
]
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

export default function Landing() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  const cheapest = Math.min(...COMPLIANCE_PLANS.map((p) => p.price))

  return (
    <div className="min-h-screen overflow-x-clip">
      <div className="lp-hero">
        <div className="lp-glow" aria-hidden="true" />
        <Coil />
        <PublicHeader />
        <main className={`${wrap} relative z-[1] grid items-center gap-9 pb-14 pt-8 lg:grid-cols-[minmax(0,.86fr)_minmax(0,1.14fr)] lg:gap-11 lg:pb-24 lg:pt-16`}>
          <div>
            <h1 className="lp-up text-[clamp(38px,5.2vw,66px)] font-extrabold leading-[1.04] tracking-[-0.035em]">Trade with clarity, not confusion.</h1>
            <p className="lp-up mt-5 max-w-[44ch] text-lg leading-relaxed text-[#C6C1DD]" style={{ animationDelay: '.1s' }}>
              Every market day, get the exact NIFTY and SENSEX zones to watch, the bias, and the level where the view fails. Explained in simple words.
            </p>
            <div className="lp-up mt-7 flex flex-wrap gap-3" style={{ animationDelay: '.2s' }}>
              <a href="#pricing" className="ze-btn ze-pri lp-shine !min-h-[52px] flex-1 !px-6 !text-base sm:flex-none">
                Join from {rupees(cheapest)}
              </a>
              <a href="#levels" className="ze-btn ze-sec !min-h-[52px] flex-1 !px-5 !text-base sm:flex-none">
                See what you get
              </a>
            </div>
            <p className="lp-up mt-4 text-sm text-[#A9A4C4]" style={{ animationDelay: '.3s' }}>
              Have a coupon code? Use it when you join.
            </p>
          </div>
          <div className="lp-up min-w-0" style={{ animationDelay: '.25s' }}>
            <SampleChart />
          </div>
        </main>
      </div>

      <section id="levels" className={section}>
        <div className={two}>
          <div>
            <h2 className={heading}>One plan a day. Four things to read.</h2>
            <p className="mt-3.5 max-w-[38ch] text-base text-[#A9A4C4]">
              Too many indicators and opinions make it hard to act. We mark the chart before the market opens, and you get only what matters.
            </p>
          </div>
          <dl>
            {TERMS.map(([cls, name, about, more]) => (
              <div key={name} className="lp-rv grid gap-1 border-t border-[#231F38] py-[18px] sm:grid-cols-[200px_1fr] sm:gap-5 lg:py-[22px]">
                <dt className={`text-[19px] font-extrabold ${cls}`}>{name}</dt>
                <dd>
                  <p className="text-base text-[#D3CFE6]">{about}</p>
                  <p className="mt-0.5 text-sm text-[#8F89AE]">{more}</p>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="oi" className={section}>
        <div className={`${two} !items-center`}>
          <div>
            <h2 className={heading}>See where option sellers are placed.</h2>
            <p className="mt-3.5 max-w-[40ch] text-base text-[#A9A4C4]">
              Call and put open interest, through the day. A plain sentence tells you which side is stronger before you read a single number.
            </p>
          </div>
          <div className="ze-card lp-rv p-5 lg:p-6">
            <p className="text-lg font-extrabold c-bull">Put side is stronger.</p>
            <div className="mb-1 mt-3.5 grid grid-cols-[1fr_64px_1fr] gap-2.5 text-[13px] font-bold">
              <span className="text-right c-bear">Calls</span>
              <span className="text-center text-[#8F89AE]">Strike</span>
              <span className="c-bull">Puts</span>
            </div>
            {STRIKES.map(([strike, calls, puts]) => (
              <div key={strike} className="grid min-h-[32px] grid-cols-[1fr_64px_1fr] items-center gap-2.5 text-sm">
                <span className="flex justify-end">
                  <i className="lp-bar block h-4 origin-right rounded-[3px] bg-[#FF6680]" style={{ width: `${calls}%` }} />
                </span>
                <strong className="text-center">{strike}</strong>
                <i className="lp-bar block h-4 origin-left rounded-[3px] bg-[#2BD9A8]" style={{ width: `${puts}%` }} />
              </div>
            ))}
            <p className="mt-2.5 text-xs text-[#8F89AE]">Sample figures</p>
          </div>
        </div>
      </section>

      <section className={section}>
        <h2 className={heading}>How a day works</h2>
        <div className="mb-6 mt-7 h-0.5 bg-[#231F38]">
          <i className="lp-bar block h-0.5 origin-left bg-gradient-to-r from-[#6D4AFF] to-[#4C8DFF]" />
        </div>
        <div className="grid gap-6 lg:grid-cols-3 lg:gap-9">
          {DAY.map(([when, title, about]) => (
            <div key={when} className="lp-rv">
              <p className="font-extrabold text-[#BBAAFF]">{when}</p>
              <h3 className="mt-1.5 text-xl font-bold">{title}</h3>
              <p className="mt-1.5 text-[#A9A4C4]">{about}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="pricing" className={section}>
        <h2 className={heading}>Same access on both plans</h2>
        <p className="mt-2.5 max-w-[60ch] text-base text-[#A9A4C4]">
          All zones, bias, invalidation levels, explanations and OI data. Pay by UPI, and your account opens once we confirm it.
        </p>
        <div className="mt-7 grid gap-3.5 md:grid-cols-2 lg:gap-[18px]">
          {COMPLIANCE_PLANS.map((p) => {
            const hot = p.slug === 'annual'
            const name = p.name.replace(' Subscription', '')
            return (
              <section key={p.slug} className={`ze-card lp-rv p-6 lg:p-7 ${hot ? '!border-[#7C5CFF] !bg-[#151029]' : ''}`}>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-bold">{name}</h3>
                  {hot && <span className="ze-tag t-vio">Lowest monthly cost</span>}
                </div>
                <p className="mt-4">
                  <strong className="text-[42px] font-extrabold leading-tight tracking-[-0.03em]">{rupees(p.price)}</strong>{' '}
                  <span className="text-[#A9A4C4]">for {p.billing_interval}</span>
                </p>
                <p className="text-sm text-[#A9A4C4]">About {rupees(Math.round(p.price / parseInt(p.billing_interval, 10)))} a month</p>
                <Link to={`/register?plan=${p.slug}`} className={`ze-btn mt-5 !min-h-[48px] w-full ${hot ? 'ze-pri lp-hot' : 'ze-sec'}`}>
                  Join {name.toLowerCase()}
                </Link>
              </section>
            )
          })}
        </div>
        <p className="mt-4 text-sm leading-relaxed text-[#A9A4C4]">
          Payments are non-refundable. Read the{' '}
          <Link to="/refund-policy" className="text-[#BBAAFF] underline">refund</Link> and{' '}
          <Link to="/cancellation-policy" className="text-[#BBAAFF] underline">cancellation</Link> policies first. Questions?{' '}
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="text-[#BBAAFF] underline">
            Ask us on WhatsApp
          </a>
          .
        </p>
      </section>
      <PublicFooter />
    </div>
  )
}
