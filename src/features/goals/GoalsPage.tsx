import { useState } from 'react'
import { ageFromBirthYear, bmrMifflinStJeor, tdee } from '../../calc/energy'
import {
  BMI_UNDERWEIGHT,
  MAX_LOSS_SHARE_PER_WEEK,
  bmi,
  suggestedCalorieTarget,
  type GoalProgress,
} from '../../calc/goals'
import { kgToLb, lbToKg, round } from '../../calc/units'
import { saveProfile } from '../../db/profile'
import type { Profile, UnitSystem } from '../../schemas/records'
import { NudgeList } from './NudgeList'
import { useGoals } from './useGoals'

const num = (s: string): number | undefined => {
  const n = Number(s)
  return s.trim() === '' || !Number.isFinite(n) ? undefined : n
}

/** Planned weekly change options in the person's own unit; stored as kg/week. */
const RATE_STEPS: Record<UnitSystem, number[]> = {
  metric: [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5],
  imperial: [-2, -1.5, -1, -0.5, 0, 0.5, 1],
}
const rateKg = (step: number, units: UnitSystem) =>
  units === 'metric' ? step : Math.round(lbToKg(step) * 10000) / 10000

export function GoalsPage() {
  const { profile, progress, nudges, dismiss, units } = useGoals()
  if (!profile || !progress) return null
  return (
    <section>
      <h1>Goals</h1>
      {nudges.length > 0 && (
        <div className="card">
          <h2>Today</h2>
          <NudgeList nudges={nudges} onDismiss={dismiss} />
        </div>
      )}
      <Progress p={progress} units={units} />
      <GoalsForm
        key={profile.updatedAt}
        profile={profile}
        weightKg={progress.weight.avg7Kg ?? progress.weight.latestKg}
      />
      <p className="small">
        Targets and calorie numbers are estimates for general wellness, not medical advice. If you
        have a health condition or are pregnant, set targets with a professional.
      </p>
    </section>
  )
}

function Progress({ p, units }: { p: GoalProgress; units: UnitSystem }) {
  const w = (kg: number, signed = false) => {
    const v = round(units === 'metric' ? kg : kgToLb(kg), 1)
    return `${signed && v > 0 ? '+' : ''}${v} ${units === 'metric' ? 'kg' : 'lb'}`
  }
  const { today, week, weight } = p
  const none =
    !today.kcalTarget &&
    !today.proteinTarget &&
    !week.workoutsTarget &&
    weight.targetKg === null &&
    weight.plannedPerWeekKg === null
  if (none)
    return (
      <div className="card muted">
        <p>Set a goal below to see your progress here and get nudges on the Today page.</p>
      </div>
    )
  return (
    <div className="goal-grid">
      {today.kcalTarget && (
        <GoalCard
          title="Calories"
          value={today.kcal ?? 0}
          target={today.kcalTarget}
          unit="kcal today"
          lines={[
            week.avgKcal !== null
              ? `This week: ${week.avgKcal} kcal/day on average`
              : 'Nothing logged this week yet',
            week.kcalOnTargetDays !== null
              ? `${week.kcalOnTargetDays} of ${week.daysLogged} logged days within 10% of target`
              : '',
          ]}
        />
      )}
      {today.proteinTarget && (
        <GoalCard
          title="Protein"
          value={today.proteinG ?? 0}
          target={today.proteinTarget}
          unit="g today"
          lines={[
            week.avgProteinG !== null
              ? `This week: ${week.avgProteinG} g/day on average`
              : 'Nothing logged this week yet',
            week.proteinTargetDays !== null
              ? `Target hit on ${week.proteinTargetDays} of ${week.daysLogged} logged days`
              : '',
          ]}
        />
      )}
      {week.workoutsTarget && (
        <GoalCard
          title="Workouts"
          value={week.workouts}
          target={week.workoutsTarget}
          unit="this week"
          lines={[
            `Previous weeks: ${p.recentWeeks.map((r) => r.workouts).join(', ')}`,
            week.daysLeft > 0
              ? `${week.daysLeft} day${week.daysLeft > 1 ? 's' : ''} left after today`
              : 'Last day of the week',
          ]}
        />
      )}
      {(weight.targetKg !== null || weight.plannedPerWeekKg !== null) && (
        <div className="card goal-card" aria-label="Weight goal">
          <h2>Weight</h2>
          <p className="stat-value">
            {weight.avg7Kg !== null
              ? w(weight.avg7Kg)
              : weight.latestKg !== null
                ? w(weight.latestKg)
                : '–'}
            <small> {weight.avg7Kg !== null ? '7-day average' : 'latest'}</small>
          </p>
          <ul className="goal-lines">
            {weight.targetKg !== null && (
              <li>
                Target {w(weight.targetKg)}
                {weight.toGoKg !== null &&
                  (Math.abs(weight.toGoKg) < 0.5
                    ? ' · reached'
                    : ` · ${w(Math.abs(weight.toGoKg))} to ${weight.toGoKg < 0 ? 'lose' : 'gain'}`)}
              </li>
            )}
            <li>
              Trend:{' '}
              {weight.trend
                ? `${w(weight.trend.kgPerWeek, true)}/week over the last ${weight.trend.spanDays} days`
                : 'needs 4+ weigh-ins over 2 weeks'}
              {weight.plannedPerWeekKg !== null &&
                ` (plan: ${w(weight.plannedPerWeekKg, true)}/week)`}
            </li>
          </ul>
        </div>
      )}
    </div>
  )
}

function GoalCard({
  title,
  value,
  target,
  unit,
  lines,
}: {
  title: string
  value: number
  target: number
  unit: string
  lines: string[]
}) {
  const pct = Math.min(100, Math.round((value / target) * 100))
  return (
    <div className="card goal-card" aria-label={`${title} goal`}>
      <h2>{title}</h2>
      <p className="stat-value">
        {Math.round(value * 10) / 10}
        <small>
          {' '}
          / {target} {unit}
        </small>
      </p>
      <div
        className="meter"
        role="meter"
        aria-label={`${title} progress`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div style={{ width: `${pct}%` }} />
      </div>
      <ul className="goal-lines">
        {lines.filter(Boolean).map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  )
}

/** The pace option nearest a stored kg/week value, in the current units (e.g. after a unit switch). */
function snapRate(kg: number | undefined, units: UnitSystem): string {
  if (kg === undefined) return ''
  const options = RATE_STEPS[units].map((s) => rateKg(s, units))
  return String(options.reduce((a, b) => (Math.abs(b - kg) < Math.abs(a - kg) ? b : a)))
}

/**
 * @param weightKg 7-day average when available (one water-heavy reading shouldn't move the
 * suggestions), else the latest weigh-in.
 */
function GoalsForm({ profile, weightKg }: { profile: Profile; weightKg: number | null }) {
  const latestKg = weightKg
  const units = profile.unitSystem
  const wUnit = units === 'metric' ? 'kg' : 'lb'
  const toDisplay = (kg: number) => String(round(units === 'metric' ? kg : kgToLb(kg), 1))
  const g = profile.goals
  const [kcal, setKcal] = useState(g.dailyKcal?.toString() ?? '')
  const [protein, setProtein] = useState(g.dailyProteinG?.toString() ?? '')
  const [workouts, setWorkouts] = useState(g.workoutsPerWeek?.toString() ?? '')
  const [target, setTarget] = useState(
    g.targetWeightKg !== undefined ? toDisplay(g.targetWeightKg) : '',
  )
  const [rate, setRate] = useState(() => snapRate(g.weeklyChangeKg, units))
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const energy =
    profile.heightCm && profile.birthYear && profile.sex && latestKg
      ? (() => {
          const bmr = bmrMifflinStJeor({
            sex: profile.sex,
            kg: latestKg,
            cm: profile.heightCm,
            age: ageFromBirthYear(profile.birthYear),
          })
          return { bmr, maintenance: tdee(bmr, profile.activityLevel) }
        })()
      : null
  const suggestion =
    energy && rate !== ''
      ? suggestedCalorieTarget({
          maintenanceKcal: energy.maintenance,
          bmrKcal: energy.bmr,
          weeklyChangeKg: Number(rate),
          sex: profile.sex!,
        })
      : null
  // Paces losing more than ~1% of body weight a week are faster than usually recommended.
  const tooFast = (kg: number) =>
    latestKg !== null && kg < 0 && -kg > latestKg * MAX_LOSS_SHARE_PER_WEEK
  // Protein guidance is per kg of body weight; above BMI 30 use the weight at BMI 25 instead,
  // since the ISSN figures come from mostly normal-weight athletes.
  const currentBmi = latestKg && profile.heightCm ? bmi(latestKg, profile.heightCm) : null
  const proteinKg =
    latestKg && currentBmi !== null && currentBmi > 30
      ? 25 * (profile.heightCm! / 100) ** 2
      : latestKg
  const proteinRange = proteinKg ? [Math.round(proteinKg * 1.4), Math.round(proteinKg * 2.0)] : null
  const targetNum = num(target)
  const targetKgInput =
    targetNum === undefined ? undefined : units === 'metric' ? targetNum : lbToKg(targetNum)
  const lowTarget =
    targetKgInput !== undefined &&
    profile.heightCm !== undefined &&
    bmi(targetKgInput, profile.heightCm) < BMI_UNDERWEIGHT

  async function save() {
    const t = num(target)
    try {
      await saveProfile({
        goals: {
          dailyKcal: num(kcal),
          dailyProteinG: num(protein),
          workoutsPerWeek: num(workouts),
          targetWeightKg:
            t === undefined ? undefined : units === 'metric' ? t : round(lbToKg(t), 2),
          weeklyChangeKg: rate === '' ? undefined : Number(rate),
        },
      })
      setMsg({ ok: true, text: 'Goals saved.' })
    } catch {
      setMsg({ ok: false, text: 'Some values are out of range. Check the numbers.' })
    }
  }

  const rateLabel = (step: number) =>
    step === 0 ? 'Maintain' : `${step < 0 ? 'Lose' : 'Gain'} ${Math.abs(step)} ${wUnit}/week`

  return (
    <div className="card">
      <h2>Set goals</h2>
      <div className="grid2">
        <label className="field">
          <span>Weight goal pace</span>
          <select value={rate} onChange={(e) => setRate(e.target.value)}>
            <option value="">No pace set</option>
            {RATE_STEPS[units].map((step) => {
              const kg = rateKg(step, units)
              const fast = tooFast(kg)
              return (
                <option key={step} value={String(kg)} disabled={fast && String(kg) !== rate}>
                  {rateLabel(step)}
                  {fast ? ' (faster than recommended)' : ''}
                </option>
              )
            })}
          </select>
        </label>
        <label className="field">
          <span>Target weight ({wUnit})</span>
          <input
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="optional"
          />
        </label>
        <label className="field">
          <span>Daily calorie target (kcal)</span>
          <input
            inputMode="numeric"
            value={kcal}
            onChange={(e) => setKcal(e.target.value)}
            placeholder="optional"
          />
        </label>
        <label className="field">
          <span>Daily protein target (g)</span>
          <input
            inputMode="numeric"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
            placeholder="optional"
          />
        </label>
        <label className="field">
          <span>Workouts per week</span>
          <input
            inputMode="numeric"
            value={workouts}
            onChange={(e) => setWorkouts(e.target.value)}
            placeholder="optional"
          />
        </label>
      </div>

      {suggestion && energy && (
        <p className="small" aria-label="Calorie suggestion">
          Suggested calorie target for that pace: ~{suggestion.kcal} kcal/day (maintenance ~
          {energy.maintenance} {suggestion.dailyAdjustment >= 0 ? '+' : '−'}{' '}
          {Math.abs(suggestion.dailyAdjustment)} kcal/day).{' '}
          {suggestion.floored &&
            `That pace would need less than the ${profile.sex === 'female' ? '1,200' : '1,500'} kcal/day (or your estimated resting energy) recommended without medical supervision, so this is held at the floor; a slower pace is the safer choice. `}
          A starting point: adjust after a few weeks of weigh-ins.{' '}
          <button className="link" onClick={() => setKcal(String(suggestion.kcal))}>
            Use {suggestion.kcal}
          </button>
        </p>
      )}
      {rate !== '' && tooFast(Number(rate)) && (
        <p className="small err">
          This pace is more than about 1% of your body weight a week, faster than usually
          recommended. Consider a slower one.
        </p>
      )}
      {lowTarget && (
        <p className="small err">
          That target weight is below a BMI of 18.5 (the WHO underweight cut-off) for your height.
          Consider talking to a professional before aiming for it.
        </p>
      )}
      {!energy && (
        <p className="small">
          Fill in your profile in Settings and log a weight to get a suggested calorie target.
        </p>
      )}
      {proteinRange && (
        <p className="small">
          For people who train, sports-nutrition guidance is roughly {proteinRange[0]}–
          {proteinRange[1]} g of protein a day (1.4–2.0 g per kg of body weight
          {proteinKg !== latestKg ? ', using the weight at a BMI of 25 for your height' : ''}; ISSN
          position stand, 2017).
        </p>
      )}

      <button onClick={save}>Save goals</button>
      {msg && (
        <p className={msg.ok ? 'ok' : 'err'} role="status">
          {msg.text}
        </p>
      )}
    </div>
  )
}
