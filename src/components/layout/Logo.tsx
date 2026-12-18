import { Link } from 'react-router-dom'

export default function Logo({ to = '/', wordClass = '' }: { to?: string; wordClass?: string }) {
  return (
    <Link to={to} aria-label="Zonal Edge home" className="inline-flex items-center gap-2.5 whitespace-nowrap text-base font-extrabold text-white">
      {/* The logo file carries its own wordmark, so only the symbol is shown */}
      <span className="relative h-9 w-9 flex-none overflow-hidden rounded-[9px] bg-[#0C1621]">
        <img src="/images/ZonalEdge.jpeg" alt="" className="absolute left-[-27.7px] top-[-21.2px] w-24 max-w-none" />
      </span>
      <span className={wordClass}>Zonal Edge</span>
    </Link>
  )
}
