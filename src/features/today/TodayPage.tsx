import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import { useSettings } from '../../settings/store'

export function TodayPage() {
  const settings = useSettings()
  const profile = useLiveQuery(() => getProfile(), [])
  const weighIns = useLiveQuery(() => db.weighIns.count(), [])

  const steps = [
    { done: !!settings.anthropicApiKey, label: 'Add your Anthropic API key' },
    {
      done: !!settings.fdcApiKey,
      label: 'Add a USDA FoodData Central key (for accurate nutrition)',
    },
    {
      done: !!(profile?.heightCm && profile.birthYear && profile.sex),
      label: 'Fill in your profile (height, birth year, sex)',
    },
    { done: (weighIns ?? 0) > 0, label: 'Log your current weight (used for calorie burn)' },
  ]
  const remaining = steps.filter((s) => !s.done).length

  return (
    <section>
      <h1>Today</h1>
      {remaining > 0 ? (
        <div className="card">
          <h2>Finish setup</h2>
          <ul className="checklist">
            {steps.map((s) => (
              <li key={s.label} className={s.done ? 'done' : ''}>
                <span aria-hidden>{s.done ? '✓' : '○'}</span> {s.label}
              </li>
            ))}
          </ul>
          <Link to="/settings" className="button">
            Open Settings
          </Link>
        </div>
      ) : (
        <div className="card muted">
          <p>Setup complete. Food and workout logging arrive in M1–M2.</p>
        </div>
      )}
    </section>
  )
}
