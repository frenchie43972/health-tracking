import type { FoodEntry, Goals, Sex, WeighIn, Workout } from '../schemas/records'
import { addDays, dayKey, nutritionStats, startOfDay, startOfWeek } from './trends'
import { round } from './units'

/**
 * Goal progress, computed in code. All weights in kg; the UI converts for display.
 */

/**
 * Energy per kg of body-weight change: the classic ~3500 kcal/lb (≈ 7700 kcal/kg) rule
 * (Wishnofsky, Am J Clin Nutr 1958). It overstates long-term loss because expenditure adapts
 * (Hall, Int J Obes 2008), so targets built on it are a starting point to adjust from the trend.
 */
export const KCAL_PER_KG = 7700

/**
 * Lowest intake the app will suggest: common guidance is not to go below ~1,200 kcal/day for
 * women or ~1,500 for men without medical supervision (NHLBI Clinical Guidelines on Obesity,
 * 1998; AHA/ACC/TOS Guideline, Jensen et al., Circulation 2014).
 */
export const MIN_SUGGESTED_KCAL: Record<Sex, number> = { female: 1200, male: 1500 }

/**
 * Losing more than ~1% of body weight a week is faster than usually recommended (Helms et al.,
 * J Int Soc Sports Nutr 2014: 0.5–1%/week; NHLBI: 0.5–1 kg/week).
 */
export const MAX_LOSS_SHARE_PER_WEEK = 0.01

/** WHO adult underweight cut-off. */
export const BMI_UNDERWEIGHT = 18.5
export const bmi = (kg: number, heightCm: number) => kg / (heightCm / 100) ** 2

/**
 * Daily intake for a planned weekly change, from maintenance (BMR × activity factor, which
 * already includes habitual exercise). Never below the estimated resting energy or the
 * supervised-diet threshold for the person's sex.
 */
export function suggestedCalorieTarget(p: {
  maintenanceKcal: number
  bmrKcal: number
  weeklyChangeKg: number
  sex: Sex
}): { kcal: number; dailyAdjustment: number; floored: boolean } {
  const dailyAdjustment = Math.round((p.weeklyChangeKg * KCAL_PER_KG) / 7)
  const raw = p.maintenanceKcal + dailyAdjustment
  const floor = Math.max(p.bmrKcal, MIN_SUGGESTED_KCAL[p.sex])
  // Round up when floored so rounding never lands below the floor.
  if (raw < floor) return { kcal: Math.ceil(floor / 10) * 10, dailyAdjustment, floored: true }
  return { kcal: Math.round(raw / 10) * 10, dailyAdjustment, floored: false }
}

/** Last weigh-in per local day within [from, to). */
function lastPerDay(weighIns: WeighIn[], from: number, to: number): Map<number, WeighIn> {
  const byDay = new Map<number, WeighIn>()
  for (const w of weighIns) {
    if (w.timestamp < from || w.timestamp >= to) continue
    const d = startOfDay(w.timestamp)
    const cur = byDay.get(d)
    if (!cur || w.timestamp > cur.timestamp) byDay.set(d, w)
  }
  return byDay
}

/**
 * Weight trend in kg/week: least-squares slope of the last weigh-in per day over the trailing
 * `windowDays`. Null with fewer than 4 weigh-in days or under 14 days between first and last,
 * since day-to-day water swings swamp shorter or sparser series.
 */
export function weightTrendPerWeek(weighIns: WeighIn[], now: number, windowDays = 28) {
  const end = addDays(startOfDay(now), 1)
  const from = addDays(end, -windowDays)
  // Whole calendar days (rounded), so a DST change doesn't shave an hour off the span.
  const pts = [...lastPerDay(weighIns, from, end)].map(([d, w]) => ({
    x: Math.round((d - from) / 864e5),
    y: w.kg,
  }))
  if (pts.length < 4) return null
  const span = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
  if (span < 14) return null
  const n = pts.length
  const mx = pts.reduce((a, p) => a + p.x, 0) / n
  const my = pts.reduce((a, p) => a + p.y, 0) / n
  const sxy = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0)
  const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0)
  return { kgPerWeek: round((sxy / sxx) * 7, 2), weighInDays: n, spanDays: Math.round(span) }
}

export interface GoalProgress {
  today: {
    kcal: number | null
    proteinG: number | null
    kcalTarget: number | null
    proteinTarget: number | null
  }
  week: {
    start: string
    daysElapsed: number
    daysLeft: number
    daysLogged: number
    avgKcal: number | null
    avgProteinG: number | null
    proteinTargetDays: number | null
    kcalOnTargetDays: number | null
    workouts: number
    workoutsTarget: number | null
  }
  /** Workouts in each of the last 4 full weeks, oldest first. */
  recentWeeks: { start: string; workouts: number }[]
  weight: {
    latestKg: number | null
    daysSinceWeighIn: number | null
    avg7Kg: number | null
    trend: ReturnType<typeof weightTrendPerWeek>
    targetKg: number | null
    plannedPerWeekKg: number | null
    /** Target minus current (7-day average when available): negative = still to lose. */
    toGoKg: number | null
    /** BMI at the target weight, when height is known. */
    targetBmi: number | null
  }
}

export function goalProgress(
  now: number,
  goals: Goals,
  data: { food: FoodEntry[]; workouts: Workout[]; weighIns: WeighIn[] },
  opts: { heightCm?: number } = {},
): GoalProgress {
  const today = startOfDay(now)
  const weekStart = startOfWeek(now)
  const elapsed: number[] = []
  for (let d = weekStart; d <= today; d = addDays(d, 1)) elapsed.push(d)
  const g = { dailyKcal: goals.dailyKcal, dailyProteinG: goals.dailyProteinG }

  const todayStats = nutritionStats([today], data.food, data.workouts, 'all', g)
  const week = nutritionStats(elapsed, data.food, data.workouts, 'all', g)
  const inWeek = (t: number) => t >= weekStart && t < addDays(today, 1)

  const recentWeeks = [4, 3, 2, 1].map((k) => {
    const s = addDays(weekStart, -7 * k)
    const e = addDays(s, 7)
    return {
      start: dayKey(s),
      workouts: data.workouts.filter((w) => w.timestamp >= s && w.timestamp < e).length,
    }
  })

  const sorted = [...data.weighIns].sort((a, b) => a.timestamp - b.timestamp)
  const latest = sorted[sorted.length - 1]
  // One value per day (the last), matching the trend's sampling.
  const last7 = [...lastPerDay(data.weighIns, addDays(today, -6), addDays(today, 1)).values()]
  const avg7 = last7.length ? round(last7.reduce((a, w) => a + w.kg, 0) / last7.length, 2) : null
  const current = avg7 ?? latest?.kg ?? null

  return {
    today: {
      kcal: todayStats.daysLogged ? todayStats.totalKcal : null,
      proteinG: todayStats.daysLogged ? todayStats.totalProteinG : null,
      kcalTarget: goals.dailyKcal ?? null,
      proteinTarget: goals.dailyProteinG ?? null,
    },
    week: {
      start: dayKey(weekStart),
      daysElapsed: elapsed.length,
      daysLeft: 7 - elapsed.length,
      daysLogged: week.daysLogged,
      avgKcal: week.avgKcal,
      avgProteinG: week.avgProteinG,
      proteinTargetDays: week.proteinTargetDays,
      kcalOnTargetDays: week.kcalOnTargetDays,
      workouts: data.workouts.filter((w) => inWeek(w.timestamp)).length,
      workoutsTarget: goals.workoutsPerWeek ?? null,
    },
    recentWeeks,
    weight: {
      latestKg: latest?.kg ?? null,
      daysSinceWeighIn: latest ? Math.round((today - startOfDay(latest.timestamp)) / 864e5) : null,
      avg7Kg: avg7,
      trend: weightTrendPerWeek(data.weighIns, now),
      targetKg: goals.targetWeightKg ?? null,
      plannedPerWeekKg: goals.weeklyChangeKg ?? null,
      toGoKg:
        goals.targetWeightKg !== undefined && current !== null
          ? round(goals.targetWeightKg - current, 2)
          : null,
      targetBmi:
        goals.targetWeightKg !== undefined && opts.heightCm
          ? round(bmi(goals.targetWeightKg, opts.heightCm), 1)
          : null,
    },
  }
}
