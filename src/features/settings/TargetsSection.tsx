import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { getProfile, saveProfile } from '../../db/profile'
import type { Profile } from '../../schemas/records'

/** Daily protein and calorie targets: the only "goals" this app has. */
export function TargetsSection() {
  const profile = useLiveQuery(() => getProfile(), [])
  if (!profile) return null
  // Keyed on updatedAt so the form picks up saved values (it remounts after a save).
  return <TargetsForm key={profile.updatedAt} profile={profile} />
}

function TargetsForm({ profile }: { profile: Profile }) {
  const [protein, setProtein] = useState(String(profile.goals.dailyProteinG ?? ''))
  const [kcal, setKcal] = useState(String(profile.goals.dailyKcal ?? ''))
  const [msg, setMsg] = useState<string | null>(null)

  const parse = (s: string, max: number) => {
    if (!s.trim()) return undefined
    const n = Math.round(Number(s))
    return Number.isFinite(n) && n > 0 && n <= max ? n : NaN
  }

  async function save() {
    const p = parse(protein, 1000)
    const k = parse(kcal, 10000)
    if (Number.isNaN(p) || Number.isNaN(k)) {
      setMsg('Enter whole numbers (protein up to 1000 g, calories up to 10000).')
      return
    }
    const goals = { ...profile.goals }
    if (p === undefined) delete goals.dailyProteinG
    else goals.dailyProteinG = p
    if (k === undefined) delete goals.dailyKcal
    else goals.dailyKcal = k
    await saveProfile({ goals })
    setMsg('Targets saved.')
  }

  return (
    <div className="card">
      <h2>Daily targets</h2>
      <div className="grid2">
        <label className="field">
          <span>Protein (g)</span>
          <input
            inputMode="numeric"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
            placeholder="e.g. 150"
          />
        </label>
        <label className="field">
          <span>Calories (kcal)</span>
          <input
            inputMode="numeric"
            value={kcal}
            onChange={(e) => setKcal(e.target.value)}
            placeholder="e.g. 2200"
          />
        </label>
      </div>
      <p className="small">
        Pick numbers that suit you; leave one blank to just track it. For specific health needs, ask
        a professional.
      </p>
      <button onClick={save}>Save targets</button>
      {msg && (
        <p className={msg === 'Targets saved.' ? 'ok' : 'err'} role="status">
          {msg}
        </p>
      )}
    </div>
  )
}
