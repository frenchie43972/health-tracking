import { BMI_UNDERWEIGHT, MAX_LOSS_SHARE_PER_WEEK, type GoalProgress } from '../calc/goals'
import { kgToLb, round } from '../calc/units'
import type { UnitSystem } from '../schemas/records'

/**
 * In-app nudges: short, deterministic messages from goal progress. Templates, not an LLM: the
 * numbers come from code and the wording is fixed, so they're instant, free and predictable.
 * General wellness only; no medical advice. Never pushes intake below a target.
 */

export type NudgeTone = 'win' | 'info' | 'heads-up'
export interface Nudge {
  /** Stable per day, so a dismissed nudge stays dismissed until tomorrow. */
  id: string
  tone: NudgeTone
  text: string
}

/** Afternoon cut-off before which "short of target" isn't worth mentioning. */
const PROTEIN_NUDGE_HOUR = 14
const EVENING_HOUR = 19

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')

export function nudges(p: GoalProgress, units: UnitSystem, now: number): Nudge[] {
  const out: Nudge[] = []
  const hour = new Date(now).getHours()
  const w = (kg: number) => {
    const v = round(units === 'metric' ? kg : kgToLb(kg), 1)
    return `${v} ${units === 'metric' ? 'kg' : 'lb'}`
  }
  const { today, week, weight } = p

  // Protein
  // Nothing logged today means "not logged", not "ate nothing": no shortfall nudge then.
  if (today.proteinTarget && today.proteinG !== null) {
    const got = today.proteinG
    const short = today.proteinTarget - got
    if (short <= 0)
      out.push({ id: 'protein-hit', tone: 'win', text: `Protein target hit today: ${fmt(got)} g.` })
    else if (hour >= PROTEIN_NUDGE_HOUR && short >= 15)
      out.push({
        id: 'protein-short',
        tone: 'info',
        text: `You're ${fmt(short)} g short of your protein target today.`,
      })
  }

  // Calories (estimates): over target, or a very light day by evening.
  if (today.kcalTarget && today.kcal !== null) {
    const over = today.kcal - today.kcalTarget
    if (over > today.kcalTarget * 0.1)
      out.push({
        id: 'kcal-over',
        tone: 'info',
        text: `You're about ${fmt(over)} kcal over today's target (estimate).`,
      })
    else if (hour >= EVENING_HOUR && today.kcal < today.kcalTarget * 0.6)
      out.push({
        id: 'kcal-light',
        tone: 'heads-up',
        text: `${fmt(today.kcal)} of ${fmt(today.kcalTarget)} kcal logged today. If that's everything, it's a light day; make sure you're eating enough.`,
      })
  }

  // Workouts this week
  if (week.workoutsTarget) {
    const left = week.workoutsTarget - week.workouts
    if (left <= 0)
      out.push({
        id: 'workouts-hit',
        tone: 'win',
        text: `Weekly workout goal reached: ${week.workouts} of ${week.workoutsTarget}.`,
      })
    else if (week.daysElapsed >= 4)
      out.push({
        id: 'workouts-left',
        tone: 'info',
        text:
          left <= week.daysLeft + 1
            ? `${week.workouts} of ${week.workoutsTarget} workouts this week; ${left} to go with ${week.daysLeft + 1} day${week.daysLeft ? 's' : ''} left including today.`
            : `${week.workouts} of ${week.workoutsTarget} workouts this week. A fresh start on Monday.`,
      })
  }

  // Weight
  const hasWeightGoal = weight.targetKg !== null || weight.plannedPerWeekKg !== null
  if (hasWeightGoal && (weight.daysSinceWeighIn === null || weight.daysSinceWeighIn >= 7))
    out.push({
      id: 'weigh-in',
      tone: 'info',
      text:
        weight.daysSinceWeighIn === null
          ? 'Log a weigh-in to start tracking your weight goal.'
          : `No weigh-in for ${weight.daysSinceWeighIn} days. A quick one keeps your trend accurate.`,
    })
  const ref = weight.avg7Kg ?? weight.latestKg
  if (weight.trend && ref !== null && -weight.trend.kgPerWeek > ref * MAX_LOSS_SHARE_PER_WEEK)
    out.push({
      id: 'fast-loss',
      tone: 'heads-up',
      text: `Your weight is trending down about ${w(-weight.trend.kgPerWeek)} a week, which is fast. Check that you're eating enough to feel well and train well.`,
    })
  if (
    weight.targetKg !== null &&
    weight.toGoKg !== null &&
    Math.abs(weight.toGoKg) < 0.5 &&
    !(weight.targetBmi !== null && weight.targetBmi < BMI_UNDERWEIGHT)
  )
    out.push({
      id: 'weight-reached',
      tone: 'win',
      text: `You're at your target weight (${w(weight.targetKg)}).`,
    })

  return out
}
