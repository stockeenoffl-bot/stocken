import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Radio } from 'lucide-react'
import { useMarket } from '@/contexts/MarketContext'
import OiChangeMonitor from '@/components/oi/OiChangeMonitor'
import { isMarketOpenIST } from '@/lib/candles'

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
}

const item = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
}

/**
 * OI page: the OI Change table (same method as the fib-swing dashboard),
 * built on the gateway from recorded Alice Blue option-chain OI.
 */
export default function OI() {
  const { market: globalMarket, setMarket: setGlobalMarket } = useMarket()
  // Page market: NIFTY / SENSEX / NIFTYBANK
  const [market, setMarket] = useState(() => (globalMarket === 'SENSEX' ? 'SENSEX' : 'NIFTY'))
  const open = isMarketOpenIST()

  // Follow the top bar toggle (NIFTY 50 / SENSEX)
  useEffect(() => {
    if (globalMarket === 'SENSEX' && market !== 'SENSEX') setMarket('SENSEX')
    else if (globalMarket === 'NIFTY 50' && market !== 'NIFTY' && market !== 'NIFTYBANK') setMarket('NIFTY')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalMarket])

  // Name dropdown -> also update the top bar toggle
  const handleMarketChange = (next: string) => {
    setMarket(next)
    if (next === 'SENSEX') setGlobalMarket('SENSEX')
    else if (next === 'NIFTY') setGlobalMarket('NIFTY 50')
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={item} className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <h1 className="text-sm font-bold text-[var(--text-primary)]">OI Change</h1>
        <span
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
            open
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-sky-500/10 border-sky-500/30 text-sky-400'
          }`}
        >
          <Radio size={10} className={open ? 'animate-pulse' : ''} />
          {open ? 'Alice Blue · LIVE' : 'Alice Blue · Market Closed'}
        </span>
      </motion.div>

      <motion.div variants={item}>
        <OiChangeMonitor market={market} onMarketChange={handleMarketChange} />
      </motion.div>
    </motion.div>
  )
}
