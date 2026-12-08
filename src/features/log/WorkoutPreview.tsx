import { useState } from 'react'
import { ACTIVITIES, activityLabel, type Intensity } from '../../calc/met'
import { kgToLb, lbToKg, round } from '../../calc/units'
import type { UnitSystem } from '../../schemas/records'
import { burnFor, type WorkoutDraft } from '../../workouts/analyzeWorkout'
import { formatSets } from '../../workouts/format'

const INTENSITIES: Intensity[] = ['light', 'moderate', 'vigorous']

export function WorkoutPreview({
  initialDrafts,
  note,
  weightKg,
  units,
  onLogWeight,
  onSave,
  onDiscard,
  saveLabel = 'Save workout',
}: {
  initialDrafts: WorkoutDraft[]
  note: string | null
  weightKg: number | undefined
  units: UnitSystem
  onLogWeight: (kg: number) => Promise<void>
  onSave: (drafts: WorkoutDraft[]) => void
  saveLabel?: string
  onDiscard: () => void
}) {
  const [drafts, setDrafts] = useState(initialDrafts)
  const [weight, setWeight] = useState('')
  const [weightErr, setWeightErr] = useState<string | null>(null)
  const wUnit = units === 'metric' ? 'kg' : 'lb'

  const update = (i: number, patch: Partial<WorkoutDraft>) =>
    setDrafts((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))

  function setDuration(i: number, v: string) {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0 || n > 1440) return
    // An edited duration is the person's own number.
    update(i, { durationMin: Math.round(n), durationStated: true, durationNote: undefined })
  }

  async function logWeight() {
    const w = Number(weight)
    const kg = units === 'metric' ? w : lbToKg(w)
    if (!Number.isFinite(kg) || kg < 20 || kg > 400)
      return setWeightErr('That weight looks out of range.')
    setWeightErr(null)
    await onLogWeight(kg)
  }

  const missingTime = drafts.some((d) => d.durationMin <= 0)
  const burns = weightKg ? drafts.map((d) => burnFor(d, weightKg)) : undefined
  const totalLow = burns?.reduce((n, b) => n + b.kcalLow, 0) ?? 0
  const totalHigh = burns?.reduce((n, b) => n + b.kcalHigh, 0) ?? 0

  return (
    <div className="card" aria-label="Preview">
      <h2>Check before saving</h2>
      {note && <p className="small">{note}</p>}

      {!weightKg && drafts.length > 0 && (
        <div className="warn" role="status">
          <p>Calories burned depend on body weight. Log your current weight to continue.</p>
          <div className="row">
            <input
              aria-label={`Your weight (${wUnit})`}
              inputMode="decimal"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder={wUnit}
            />
            <button onClick={logWeight} disabled={!weight.trim()}>
              Log weight
            </button>
          </div>
          {weightErr && <p className="err">{weightErr}</p>}
        </div>
      )}

      {drafts.length === 0 ? (
        <p className="muted">No exercise found.</p>
      ) : (
        <ul className="food-items">
          {drafts.map((d, i) => {
            const b = burns?.[i]
            return (
              <li key={i} className="food-item">
                <div className="food-head">
                  <input
                    aria-label="Workout name"
                    className="title-input"
                    value={d.label}
                    onChange={(e) => update(i, { label: e.target.value })}
                  />
                  <button
                    className="link danger-text"
                    aria-label={`Remove ${d.label}`}
                    onClick={() => setDrafts((ds) => ds.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </div>
                <div className="workout-nums">
                  <label>
                    <span>Activity</span>
                    <select
                      aria-label={`${d.label} activity`}
                      value={d.activity}
                      onChange={(e) =>
                        update(i, { activity: e.target.value as WorkoutDraft['activity'] })
                      }
                    >
                      {ACTIVITIES.map((a) => (
                        <option key={a} value={a}>
                          {activityLabel(a)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Intensity</span>
                    <select
                      aria-label={`${d.label} intensity`}
                      value={d.intensity}
                      onChange={(e) => update(i, { intensity: e.target.value as Intensity })}
                    >
                      {INTENSITIES.map((x) => (
                        <option key={x} value={x}>
                          {x[0]!.toUpperCase() + x.slice(1)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Minutes{d.durationStated ? '' : ' (est.)'}</span>
                    <input
                      aria-label={`${d.label} minutes`}
                      type="number"
                      min={0}
                      value={d.durationMin === 0 ? '' : d.durationMin}
                      onChange={(e) => setDuration(i, e.target.value)}
                    />
                  </label>
                </div>
                {d.exercises.length > 0 && (
                  <ul className="exercise-list">
                    {d.exercises.map((e, k) => (
                      <li key={k}>
                        <strong>{e.name}</strong> {formatSets(e.sets, units)}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="small">
                  {b ? (
                    <>
                      ≈ {b.kcalLow}–{b.kcalHigh} kcal burned (MET {b.met}: {b.metRef})
                    </>
                  ) : (
                    'Calories burned: log your weight first'
                  )}
                  {d.distanceKm !== undefined && (
                    <>
                      {' '}
                      ·{' '}
                      {units === 'metric'
                        ? `${round(d.distanceKm, 2)} km`
                        : `${round(d.distanceKm / 1.609344, 2)} mi`}
                    </>
                  )}
                  {d.durationNote && <> · {d.durationNote}</>}
                  {d.assumptions.length > 0 && <> · Assumed: {d.assumptions.join('; ')}</>}
                  {b?.paceIgnored && <> · {b.paceIgnored}</>}
                </p>
              </li>
            )
          })}
        </ul>
      )}

      {burns && drafts.length > 0 && (
        <p className="totals">
          <strong>Total:</strong> ≈ {totalLow}–{totalHigh} kcal burned (active calories, estimate) ·
          at{' '}
          {units === 'metric' ? `${round(weightKg!, 1)} kg` : `${Math.round(kgToLb(weightKg!))} lb`}
        </p>
      )}

      {missingTime && drafts.length > 0 && (
        <p className="warn" role="status">
          Add the minutes for each activity to estimate calories.
        </p>
      )}
      <div className="row">
        <button
          onClick={() => onSave(drafts)}
          disabled={drafts.length === 0 || !weightKg || missingTime}
        >
          {saveLabel}
        </button>
        <button className="secondary" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  )
}
