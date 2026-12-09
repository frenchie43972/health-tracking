import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { localDayBounds, sumItems } from '../../calc/nutrition'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import { activityLabel } from '../../calc/met'
import {
  MealSchema,
  foodEntryLabel,
  type FoodEntry,
  type UnitSystem,
  type Workout,
} from '../../schemas/records'
import { useSettings } from '../../settings/store'
import { formatSets } from '../../workouts/format'
import { NudgeList } from '../goals/NudgeList'
import { useGoals } from '../goals/useGoals'

export function TodayPage() {
  const settings = useSettings()
  const goalsState = useGoals()
  const profile = useLiveQuery(() => getProfile(), [])
  const weighIns = useLiveQuery(() => db.weighIns.count(), [])
  const [start, end] = useToday()
  const entries = useLiveQuery(
    () => db.foodEntries.where('timestamp').between(start, end, true, false).sortBy('timestamp'),
    [start, end],
  )
  const workouts = useLiveQuery(
    () => db.workouts.where('timestamp').between(start, end, true, false).sortBy('timestamp'),
    [start, end],
  )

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
  const totals = sumItems((entries ?? []).flatMap((e) => e.items))
  const goals = profile?.goals ?? {}
  const burnLow = (workouts ?? []).reduce((n, w) => n + w.kcalLow, 0)
  const burnHigh = (workouts ?? []).reduce((n, w) => n + w.kcalHigh, 0)
  const burnMid = Math.round((burnLow + burnHigh) / 2)

  return (
    <section>
      <h1>Today</h1>

      <div className="card">
        <div className="stats">
          <Stat label="Calories" value={totals.kcal} unit="kcal" target={goals.dailyKcal} />
          <Stat label="Protein" value={totals.proteinG} unit="g" target={goals.dailyProteinG} />
          <Stat label="Carbs" value={totals.carbsG} unit="g" />
          <Stat label="Fat" value={totals.fatG} unit="g" />
        </div>
        <p className="small">
          Fiber {totals.fiberG} g · Sodium {totals.sodiumMg} mg
          {!goals.dailyKcal && !goals.dailyProteinG && (
            <>
              {' '}
              · <Link to="/goals">Set daily targets</Link>
            </>
          )}
        </p>
        {burnHigh > 0 && (
          <p className="small" aria-label="Net calories">
            Workouts ≈ {burnLow}–{burnHigh} kcal burned · Net ≈ {totals.kcal - burnMid} kcal (eaten
            minus workouts, estimate)
          </p>
        )}
        <Link to="/log" className="button">
          + Log
        </Link>
      </div>

      {goalsState.nudges.length > 0 && (
        <div className="card" aria-label="Coaching">
          <NudgeList nudges={goalsState.nudges} onDismiss={goalsState.dismiss} />
          <Link to="/goals" className="small">
            Goals and progress
          </Link>
        </div>
      )}

      {entries && entries.length > 0 && <EntriesByMeal entries={entries} />}
      {workouts && workouts.length > 0 && (
        <WorkoutsToday workouts={workouts} units={profile?.unitSystem ?? 'imperial'} />
      )}

      {remaining > 0 && (
        <div className="card">
          <h2>Finish setup</h2>
          <ul className="checklist">
            {steps.map((s) => (
              <li key={s.label} className={s.done ? 'done' : ''}>
                <span aria-hidden>{s.done ? '✓' : '○'}</span> {s.label}
              </li>
            ))}
          </ul>
          <Link to="/settings" className="button secondary-button">
            Open Settings
          </Link>
        </div>
      )}
    </section>
  )
}

function Stat({
  label,
  value,
  unit,
  target,
}: {
  label: string
  value: number
  unit: string
  target?: number
}) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : undefined
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {value}
        <small>
          {' '}
          {target ? `/ ${target} ` : ''}
          {unit}
        </small>
      </span>
      {pct !== undefined && (
        <div
          className="meter"
          role="meter"
          aria-label={`${label} progress`}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  )
}

function EntriesByMeal({ entries }: { entries: FoodEntry[] }) {
  return (
    <div className="card">
      <h2>Food today</h2>
      {MealSchema.options.map((meal) => {
        const list = entries.filter((e) => e.meal === meal)
        if (list.length === 0) return null
        const t = sumItems(list.flatMap((e) => e.items))
        return (
          <div key={meal} className="meal-group">
            <h3>
              {meal[0]!.toUpperCase() + meal.slice(1)}{' '}
              <span className="small">
                {t.kcal} kcal · {t.proteinG} g protein
              </span>
            </h3>
            <ul className="entry-list">
              {list.map((e) => {
                const et = sumItems(e.items)
                return (
                  <li key={e.id}>
                    <span>
                      {e.items.map((i) => i.name.split(',')[0]).join(', ')}{' '}
                      <span className="small">
                        {et.kcal} kcal · {et.proteinG} g P
                      </span>
                    </span>
                    <button
                      className="link danger-text"
                      aria-label={`Delete ${foodEntryLabel(e)}`}
                      onClick={() => {
                        if (confirm('Delete this entry?')) db.foodEntries.delete(e.id)
                      }}
                    >
                      Delete
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

function WorkoutsToday({ workouts, units }: { workouts: Workout[]; units: UnitSystem }) {
  return (
    <div className="card">
      <h2>Workouts today</h2>
      <ul className="entry-list">
        {workouts.map((w) => (
          <li key={w.id}>
            <span>
              {w.label ?? (w.activity ? activityLabel(w.activity) : w.kind)}{' '}
              <span className="small">
                {w.durationMin} min · ≈ {w.kcalLow}–{w.kcalHigh} kcal
                {w.exercises.length > 0 &&
                  ` · ${w.exercises.map((e) => `${e.name} ${formatSets(e.sets, units)}`).join('; ')}`}
              </span>
            </span>
            <button
              className="link danger-text"
              aria-label={`Delete ${w.label ?? w.rawText}`}
              onClick={() => {
                if (confirm('Delete this workout?')) db.workouts.delete(w.id)
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Today's [start, end) in local time, rolling over at midnight and when the tab wakes up. */
function useToday(): [number, number] {
  const [bounds, setBounds] = useState(() => localDayBounds())
  useEffect(() => {
    const refresh = () => {
      const next = localDayBounds()
      setBounds((cur) => (cur[0] === next[0] ? cur : next))
    }
    // Timers can be throttled or paused in background tabs, so also check on visibility.
    const timer = setTimeout(refresh, Math.max(1000, bounds[1] - Date.now() + 1000))
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [bounds])
  return bounds
}
