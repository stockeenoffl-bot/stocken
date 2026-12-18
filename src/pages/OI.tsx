import { useState } from 'react'
import { useMarket } from '@/contexts/MarketContext'
import OiChangeMonitor from '@/components/oi/OiChangeMonitor'

/** Open interest. NIFTY and SENSEX stay in step with the other pages; BANKNIFTY exists only here. */
export default function OI() {
  const { market, setMarket } = useMarket()
  const [bank, setBank] = useState(false)
  return (
    <OiChangeMonitor
      market={bank ? 'NIFTYBANK' : market === 'SENSEX' ? 'SENSEX' : 'NIFTY'}
      onMarketChange={(m) => {
        setBank(m === 'NIFTYBANK')
        if (m !== 'NIFTYBANK') setMarket(m === 'SENSEX' ? 'SENSEX' : 'NIFTY 50')
      }}
    />
  )
}
