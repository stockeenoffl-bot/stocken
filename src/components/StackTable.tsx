import { useEffect, useRef, type ReactNode } from 'react'

/** A table that turns into one card per row on phones, each value labelled with its column heading. */
export default function StackTable({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null)
  useEffect(() => {
    const heads = [...(ref.current?.tHead?.rows[0]?.cells || [])].map((c) => c.textContent?.trim() || '')
    for (const body of ref.current?.tBodies || [])
      for (const row of body.rows) for (const [i, cell] of [...row.cells].entries()) if (cell.colSpan === 1) cell.dataset.label = heads[i] || ''
  })
  return (
    <table ref={ref} className={`ze-stack ${className}`}>
      {children}
    </table>
  )
}
