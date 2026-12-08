import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { ageFromBirthYear, bmrMifflinStJeor, tdee } from '../../calc/energy'
import { cmToFeetInches, feetInchesToCm, kgToLb, lbToKg, round } from '../../calc/units'
import { db } from '../../db/db'
import { addWeighIn, getProfile, saveProfile } from '../../db/profile'
import type { ActivityLevel, Profile, Sex, UnitSystem } from '../../schemas/records'

const ACTIVITY: { value: ActivityLevel; label: string }[] = [
  { value: 'sedentary', label: 'Sedentary (desk job, little exercise)' },
  { value: 'light', label: 'Light (1–3 workouts/week)' },
  { value: 'moderate', label: 'Moderate (3–5 workouts/week)' },
  { value: 'active', label: 'Active (6–7 workouts/week)' },
  { value: 'very_active', label: 'Very active (physical job + training)' },
]

const num = (s: string): number | undefined => {
  const n = Number(s)
  return s.trim() === '' || !Number.isFinite(n) ? undefined : n
}

export function ProfileSection() {
  const profile = useLiveQuery(() => getProfile(), [])
  const lastWeigh = useLiveQuery(() => db.weighIns.orderBy('timestamp').last(), [])
  // Lives here (not in the form) so it survives the form remounting after a save.
  const [msg, setMsg] = useState<Msg | null>(null)
  if (!profile) return null
  // Remount the form when the stored profile changes (save, backup import) so fields reset.
  return (
    <ProfileForm
      key={profile.updatedAt}
      profile={profile}
      lastKg={lastWeigh?.kg}
      msg={msg}
      setMsg={setMsg}
    />
  )
}

type Msg = { ok: boolean; text: string }

function ProfileForm({
  profile,
  lastKg,
  msg,
  setMsg,
}: {
  profile: Profile
  lastKg: number | undefined
  msg: Msg | null
  setMsg: (m: Msg | null) => void
}) {
  const [units, setUnits] = useState<UnitSystem>(profile.unitSystem)
  const fi = profile.heightCm ? cmToFeetInches(profile.heightCm) : undefined
  const [feet, setFeet] = useState(fi ? String(fi.feet) : '')
  const [inches, setInches] = useState(fi ? String(fi.inches) : '')
  const [cm, setCm] = useState(profile.heightCm ? String(round(profile.heightCm, 1)) : '')
  const [birthYear, setBirthYear] = useState(profile.birthYear ? String(profile.birthYear) : '')
  const [sex, setSex] = useState<Sex | ''>(profile.sex ?? '')
  const [activity, setActivity] = useState<ActivityLevel>(profile.activityLevel)
  const [weight, setWeight] = useState('')
  const [kcalTarget, setKcalTarget] = useState(profile.goals.dailyKcal?.toString() ?? '')
  const [proteinTarget, setProteinTarget] = useState(profile.goals.dailyProteinG?.toString() ?? '')

  // Convert the height being edited when switching units.
  function switchUnits(next: UnitSystem) {
    if (next === units) return
    if (next === 'metric') {
      const f = num(feet)
      if (f !== undefined) setCm(String(round(feetInchesToCm(f, num(inches) ?? 0), 1)))
    } else {
      const c = num(cm)
      if (c !== undefined) {
        const r = cmToFeetInches(c)
        setFeet(String(r.feet))
        setInches(String(r.inches))
      }
    }
    setUnits(next)
  }

  async function save() {
    const f = num(feet)
    const heightCm =
      units === 'metric'
        ? num(cm)
        : f !== undefined
          ? feetInchesToCm(f, num(inches) ?? 0)
          : undefined
    try {
      await saveProfile({
        unitSystem: units,
        heightCm,
        birthYear: num(birthYear),
        sex: sex || undefined,
        activityLevel: activity,
        goals: {
          ...profile.goals,
          dailyKcal: num(kcalTarget),
          dailyProteinG: num(proteinTarget),
        },
      })
      setMsg({ ok: true, text: 'Profile saved.' })
    } catch {
      setMsg({
        ok: false,
        text: 'Some values are out of range. Check height, birth year and targets.',
      })
    }
  }

  async function logWeight() {
    const w = num(weight)
    if (w === undefined) return
    const kg = units === 'metric' ? w : lbToKg(w)
    if (kg < 20 || kg > 400) return setMsg({ ok: false, text: 'That weight looks out of range.' })
    await addWeighIn(kg)
    setWeight('')
    setMsg({ ok: true, text: 'Weight logged.' })
  }

  const wUnit = units === 'metric' ? 'kg' : 'lb'
  const lastDisplay =
    lastKg === undefined
      ? null
      : `${round(units === 'metric' ? lastKg : kgToLb(lastKg), 1)} ${wUnit}`

  return (
    <div className="card">
      <h2>Profile</h2>
      <p className="small">Used to estimate calories burned and daily energy needs.</p>

      <div className="segmented" role="group" aria-label="Units">
        {(['imperial', 'metric'] as const).map((u) => (
          <button key={u} className={units === u ? 'active' : ''} onClick={() => switchUnits(u)}>
            {u === 'imperial' ? 'lb / ft' : 'kg / cm'}
          </button>
        ))}
      </div>

      <div className="grid2">
        {units === 'imperial' ? (
          <div className="field">
            <span>Height</span>
            <div className="row tight">
              <input
                aria-label="Feet"
                inputMode="numeric"
                value={feet}
                onChange={(e) => setFeet(e.target.value)}
                placeholder="ft"
              />
              <input
                aria-label="Inches"
                inputMode="decimal"
                value={inches}
                onChange={(e) => setInches(e.target.value)}
                placeholder="in"
              />
            </div>
          </div>
        ) : (
          <label className="field">
            <span>Height (cm)</span>
            <input inputMode="decimal" value={cm} onChange={(e) => setCm(e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>Birth year</span>
          <input
            inputMode="numeric"
            value={birthYear}
            onChange={(e) => setBirthYear(e.target.value)}
            placeholder="e.g. 1985"
          />
        </label>
        <label className="field">
          <span>Sex (for energy equations)</span>
          <select value={sex} onChange={(e) => setSex(e.target.value as Sex | '')}>
            <option value="">Choose…</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </label>
        <label className="field">
          <span>Activity level</span>
          <select value={activity} onChange={(e) => setActivity(e.target.value as ActivityLevel)}>
            {ACTIVITY.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Daily calorie target (kcal)</span>
          <input
            inputMode="numeric"
            value={kcalTarget}
            onChange={(e) => setKcalTarget(e.target.value)}
            placeholder="optional"
          />
        </label>
        <label className="field">
          <span>Daily protein target (g)</span>
          <input
            inputMode="numeric"
            value={proteinTarget}
            onChange={(e) => setProteinTarget(e.target.value)}
            placeholder="optional"
          />
        </label>
      </div>
      <button onClick={save}>Save profile</button>
      <EnergyEstimate profile={profile} kg={lastKg} />

      <hr />
      <div className="field">
        <span>Weight {lastDisplay && <em className="small">(last: {lastDisplay})</em>}</span>
        <div className="row tight">
          <input
            aria-label={`Weight in ${wUnit}`}
            inputMode="decimal"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            placeholder={wUnit}
          />
          <button className="secondary" onClick={logWeight} disabled={num(weight) === undefined}>
            Log weight
          </button>
        </div>
      </div>
      {msg && (
        <p className={msg.ok ? 'ok' : 'err'} role="status">
          {msg.text}
        </p>
      )}
    </div>
  )
}

/** BMR and maintenance from the saved profile + latest weigh-in (estimates, not medical advice). */
function EnergyEstimate({ profile, kg }: { profile: Profile; kg: number | undefined }) {
  if (!profile.heightCm || !profile.birthYear || !profile.sex || !kg) {
    return (
      <p className="small">
        Save height, birth year and sex, and log a weight, to see your estimated daily energy needs.
      </p>
    )
  }
  const bmr = bmrMifflinStJeor({
    sex: profile.sex,
    kg,
    cm: profile.heightCm,
    age: ageFromBirthYear(profile.birthYear),
  })
  return (
    <p className="small" aria-label="Energy estimate">
      Estimated resting burn (BMR): ~{bmr} kcal/day. Maintenance at your activity level: ~
      {tdee(bmr, profile.activityLevel)} kcal/day, which already includes typical exercise. Since
      the Today view subtracts logged workouts, a baseline of ~{tdee(bmr, 'sedentary')} kcal/day
      (sedentary) avoids counting exercise twice. Mifflin–St Jeor estimate; individual needs vary.
    </p>
  )
}
