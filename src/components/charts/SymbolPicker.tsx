import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { aliceBlueService, type SymbolResult } from '@/services/aliceBlueService'

const QUICK = ['NIFTY 50', 'SENSEX', 'BANKNIFTY', 'FINNIFTY', 'INDIA VIX', 'RELIANCE', 'HDFCBANK']

/** Symbols found by search look like "NSE:TCS:11536"; people only need the middle. */
export const symbolName = (s: string) => (s.split(':').length === 3 ? s.split(':')[1] : s)

export default function SymbolPicker({ value, onChange }: { value: string; onChange: (symbol: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [found, setFound] = useState<SymbolResult[] | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setFound(null)
    if (text.trim().length < 2) return
    let alive = true
    const id = setTimeout(() => {
      aliceBlueService
        .searchSymbols(text.trim())
        .then((r) => alive && setFound(r))
        .catch(() => alive && setFound([]))
    }, 250)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [text])
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [open])

  const searching = text.trim().length >= 2
  const list = searching ? (found || []).map((r) => ({ ref: r.ref, name: r.symbol, about: `${r.name} ${r.exchange}`.trim() })) : QUICK.map((s) => ({ ref: s, name: s, about: '' }))

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} className="ze-btn ze-sec !px-3" onClick={() => setOpen(!open)}>
        <Search size={16} /> {symbolName(value)} <ChevronDown size={15} />
      </button>
      {open && (
        <div className="ze-pop ze-popin absolute left-0 top-[52px] z-30 w-[300px] max-w-[calc(100vw-28px)] p-2">
          <input
            autoFocus
            className="ze-in"
            aria-label="Search an index or share"
            placeholder="Search, for example TCS"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          />
          <div className="mt-1.5 max-h-72 overflow-y-auto">
            {list.map((r) => (
              <button
                key={r.ref}
                type="button"
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[9px] px-3 text-left text-sm hover:bg-[#241F3A]"
                onClick={() => {
                  onChange(r.ref)
                  setOpen(false)
                  setText('')
                }}
              >
                <strong className="whitespace-nowrap">{r.name}</strong>
                <span className="truncate text-xs text-[#8F89AE]">{r.about}</span>
              </button>
            ))}
            {searching && !list.length && <p className="px-3 py-4 text-sm text-[#A9A4C4]">{found ? 'No match. Try the share name.' : 'Searching'}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
