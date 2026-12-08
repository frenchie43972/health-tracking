import type { Nudge } from '../../coaching/nudges'

const ICON: Record<Nudge['tone'], string> = { win: '✓', info: '•', 'heads-up': '!' }

export function NudgeList({
  nudges,
  onDismiss,
}: {
  nudges: Nudge[]
  onDismiss: (id: string) => void
}) {
  if (nudges.length === 0) return null
  return (
    <ul className="nudges" aria-label="Nudges">
      {nudges.map((n) => (
        <li key={n.id} className={`nudge nudge-${n.tone}`}>
          <span aria-hidden className="nudge-icon">
            {ICON[n.tone]}
          </span>
          <span>{n.text}</span>
          <button
            className="link"
            aria-label={`Dismiss: ${n.text}`}
            title="Hide until tomorrow"
            onClick={() => onDismiss(n.id)}
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  )
}
