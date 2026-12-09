import { useState } from 'react'
import type { DayTotals } from '../../calc/trends'

const W = 480
const H = 150
const PAD_TOP = 14
const PAD_BOTTOM = 20

const weekday = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'narrow' })
const dateLabel = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/**
 * One metric per day as bars, with the target as a dashed line and a tooltip on hover/focus.
 * One series, so no legend; the card title names it. The day list below is the table view.
 */
export function DayBars({
  days,
  metric,
  unit,
  target,
  tone,
  title,
}: {
  days: DayTotals[]
  metric: 'kcal' | 'proteinG'
  unit: string
  target?: number
  tone: string
  title: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const values = days.map((d) => d[metric])
  const max = Math.max(target ?? 0, ...values.map((v) => v ?? 0), 1) * 1.1
  const plotH = H - PAD_TOP - PAD_BOTTOM
  const y = (v: number) => PAD_TOP + plotH - (v / max) * plotH
  const slot = W / days.length
  const barW = Math.max(3, Math.min(26, slot - 4))
  const labelEvery = days.length <= 7 ? 1 : 5
  const h = hover !== null ? days[hover] : null

  return (
    <div className="daybars">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        onMouseLeave={() => setHover(null)}
      >
        <line className="axis" x1={0} x2={W} y1={y(0)} y2={y(0)} />
        {days.map((d, i) => {
          const v = d[metric]
          const cx = slot * i + slot / 2
          const top = v ? y(v) : y(0)
          const bh = y(0) - top
          return (
            <g key={d.day}>
              {v !== null && bh > 0 ? (
                <path
                  className={`bar${hover === i ? ' bar-hover' : ''}`}
                  style={{ fill: tone, animationDelay: `${i * 25}ms` }}
                  d={roundedTop(cx - barW / 2, top, barW, bh, Math.min(4, barW / 2, bh))}
                />
              ) : (
                <circle className="bar-empty" cx={cx} cy={y(0) - 3} r={1.6} />
              )}
              {(i % labelEvery === 0 || i === days.length - 1) && (
                <text
                  className={`tick${i === days.length - 1 ? ' tick-today' : ''}`}
                  x={cx}
                  y={H - 5}
                  textAnchor="middle"
                >
                  {days.length <= 7 ? weekday(d.day) : new Date(d.day).getDate()}
                </text>
              )}
              {/* Hit target wider than the bar */}
              <rect
                className="hit"
                x={slot * i}
                y={0}
                width={slot}
                height={H}
                tabIndex={0}
                aria-label={`${dateLabel(d.day)}: ${v === null ? 'not logged' : `${Math.round(v)} ${unit}`}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
            </g>
          )
        })}
        {target ? (
          <g className="target">
            <line x1={0} x2={W} y1={y(target)} y2={y(target)} />
            <text x={W - 2} y={y(target) - 4} textAnchor="end">
              target {target}
            </text>
          </g>
        ) : null}
      </svg>
      {h && hover !== null && (
        <div
          className="tooltip"
          style={{ left: `${((slot * hover + slot / 2) / W) * 100}%` }}
          role="status"
        >
          <strong>{dateLabel(h.day)}</strong>
          <span>{h[metric] === null ? 'Not logged' : `${Math.round(h[metric]!)} ${unit}`}</span>
        </div>
      )}
    </div>
  )
}

function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}
