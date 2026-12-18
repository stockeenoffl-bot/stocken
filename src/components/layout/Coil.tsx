/** Slowly turning ribbon of light behind the landing hero and sign-in pages. Decoration only. */
const RINGS = Array.from({ length: 74 }, (_, i) => {
  const t = i / 73
  const a = t * Math.PI * 1.25 - 1.9
  const s = Math.sin(t * Math.PI)
  return {
    cx: 470 + Math.cos(a) * 235,
    cy: 450 + Math.sin(a) * 235,
    rx: 150 + 46 * s,
    ry: 34 + 34 * Math.abs(Math.cos(a)),
    turn: (a * 180) / Math.PI + 12,
    width: 1.2 + 2 * s,
    opacity: 0.18 + 0.5 * s,
  }
})

export default function Coil() {
  return (
    <div className="lp-coil" aria-hidden="true">
      <svg viewBox="0 0 900 900">
        <defs>
          <linearGradient id="lp-coil" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#6D4AFF" stopOpacity="0" />
            <stop offset=".45" stopColor="#8E6BFF" />
            <stop offset=".7" stopColor="#E26BFF" />
            <stop offset="1" stopColor="#4C8DFF" stopOpacity=".1" />
          </linearGradient>
        </defs>
        {RINGS.map((r, i) => (
          <ellipse
            key={i}
            cx={r.cx}
            cy={r.cy}
            rx={r.rx}
            ry={r.ry}
            transform={`rotate(${r.turn} ${r.cx} ${r.cy})`}
            fill="none"
            stroke="url(#lp-coil)"
            strokeWidth={r.width}
            opacity={r.opacity}
          />
        ))}
      </svg>
    </div>
  )
}
