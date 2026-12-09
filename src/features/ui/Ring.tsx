import { useCountUp } from './motion'

const R = 52
const C = 2 * Math.PI * R

/** Animated progress ring with a count-up number in the middle. */
export function Ring({
  label,
  value,
  target,
  unit,
  tone,
  goodWhenOver = false,
}: {
  label: string
  value: number
  target?: number
  unit: string
  /** CSS color for the progress arc. */
  tone: string
  /** Protein: reaching the target is the point. Calories: going over is just "over". */
  goodWhenOver?: boolean
}) {
  const shown = useCountUp(value)
  const frac = target ? Math.min(1, value / target) : 0
  const reached = !!target && value >= target
  const over = !!target && value > target
  const left = target ? Math.round(target - value) : 0
  const status = !target
    ? 'No target set'
    : reached
      ? goodWhenOver
        ? 'Goal hit!'
        : over
          ? `${Math.round(value - target)} ${unit} over`
          : 'Right on target'
      : `${left} ${unit} to go`
  const celebrate = reached && goodWhenOver
  return (
    <figure
      className={`ring${celebrate ? ' ring-done' : ''}`}
      role="img"
      aria-label={`${label}: ${Math.round(value)} ${unit}${target ? ` of ${target} ${unit}` : ''}. ${status}`}
    >
      <div className="ring-wrap">
        <svg viewBox="0 0 120 120" aria-hidden>
          <circle className="ring-track" cx="60" cy="60" r={R} />
          <circle
            className="ring-arc"
            cx="60"
            cy="60"
            r={R}
            style={{ stroke: tone, strokeDasharray: C, strokeDashoffset: C * (1 - frac) }}
          />
        </svg>
        <div className="ring-center">
          <span className="ring-value">{Math.round(shown)}</span>
          <span className="ring-unit">{target ? `of ${target} ${unit}` : unit}</span>
        </div>
        {celebrate && (
          <div className="burst" aria-hidden>
            {Array.from({ length: 14 }, (_, i) => (
              <span key={i} style={{ ['--i' as string]: i }} />
            ))}
          </div>
        )}
      </div>
      <figcaption>
        <strong>{label}</strong>
        <span className={celebrate ? 'ring-status good' : 'ring-status'}>{status}</span>
      </figcaption>
    </figure>
  )
}
