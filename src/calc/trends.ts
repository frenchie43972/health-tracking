import { MUSCLE_GROUPS } from '../ai/prompts/workout'
import type { FoodEntry, WeighIn, Workout } from '../schemas/records'
import { round } from './units'

/**
 * Pure aggregation for charts and the weekly summary. Days are local calendar days; a day with
 * no food entries is "not logged" (null), not "ate zero", so averages only use logged days.
 */

/** Local midnight for a timestamp. */
export function startOfDay(t: number): number {
  const d = new Date(t)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Local midnight `n` calendar days after `dayStart` (DST-safe: uses the calendar, not 24 h). */
export function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()
}

/** Monday 00:00 local of the week containing t. */
export function startOfWeek(t: number): number {
  const day = startOfDay(t)
  const dow = (new Date(day).getDay() + 6) % 7 // Mon = 0
  return addDays(day, -dow)
}

/** The `count` local day starts ending with the day containing `end`. */
export function lastDays(end: number, count: number): number[] {
  const last = startOfDay(end)
  return Array.from({ length: count }, (_, i) => addDays(last, i - count + 1))
}

export function dayKey(t: number): string {
  const d = new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export interface DailyPoint {
  day: number
  /** null when nothing was logged that day. */
  kcal: number | null
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  fiberG: number | null
  sodiumMg: number | null
  /** Active kcal from workouts (0 when none). */
  burnLow: number
  burnHigh: number
  burnMid: number
  workouts: number
  workoutMin: number
}

export function dailySeries(days: number[], food: FoodEntry[], workouts: Workout[]): DailyPoint[] {
  const byDay = new Map<number, DailyPoint>()
  for (const day of days)
    byDay.set(day, {
      day,
      kcal: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
      fiberG: null,
      sodiumMg: null,
      burnLow: 0,
      burnHigh: 0,
      burnMid: 0,
      workouts: 0,
      workoutMin: 0,
    })
  for (const e of food) {
    const p = byDay.get(startOfDay(e.timestamp))
    if (!p) continue
    for (const i of e.items) {
      p.kcal = (p.kcal ?? 0) + i.kcal
      p.proteinG = (p.proteinG ?? 0) + i.proteinG
      p.carbsG = (p.carbsG ?? 0) + i.carbsG
      p.fatG = (p.fatG ?? 0) + i.fatG
      p.fiberG = (p.fiberG ?? 0) + i.fiberG
      p.sodiumMg = (p.sodiumMg ?? 0) + i.sodiumMg
    }
    // An entry with no items still marks the day as logged.
    p.kcal ??= 0
    p.proteinG ??= 0
    p.carbsG ??= 0
    p.fatG ??= 0
    p.fiberG ??= 0
    p.sodiumMg ??= 0
  }
  for (const w of workouts) {
    const p = byDay.get(startOfDay(w.timestamp))
    if (!p) continue
    p.burnLow += w.kcalLow
    p.burnHigh += w.kcalHigh
    p.workouts++
    p.workoutMin += w.durationMin
  }
  return days.map((d) => {
    const p = byDay.get(d)!
    const r1 = (x: number | null) => (x === null ? null : round(x, 1))
    return {
      ...p,
      kcal: p.kcal === null ? null : Math.round(p.kcal),
      proteinG: r1(p.proteinG),
      carbsG: r1(p.carbsG),
      fatG: r1(p.fatG),
      fiberG: r1(p.fiberG),
      sodiumMg: p.sodiumMg === null ? null : Math.round(p.sodiumMg),
      burnMid: Math.round((p.burnLow + p.burnHigh) / 2),
    }
  })
}

/** Trailing mean over `window` points, skipping nulls; null when the window has no values. */
export function rollingMean(values: (number | null)[], window = 7): (number | null)[] {
  return values.map((_, i) => {
    const slice = values
      .slice(Math.max(0, i - window + 1), i + 1)
      .filter((v): v is number => v !== null)
    return slice.length ? round(slice.reduce((a, b) => a + b, 0) / slice.length, 1) : null
  })
}

/** Mean of the non-null values (rounded to 0.1), or null. */
export function meanOf(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null)
  return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length, 1) : null
}

/** Last weigh-in per day across `days` (null if none), with a 7-day trailing mean. */
export function weightSeries(days: number[], weighIns: WeighIn[]) {
  const latest = new Map<number, WeighIn>()
  for (const w of weighIns) {
    const d = startOfDay(w.timestamp)
    const cur = latest.get(d)
    if (!cur || w.timestamp > cur.timestamp) latest.set(d, w)
  }
  const kg = days.map((d) => (latest.has(d) ? round(latest.get(d)!.kg, 2) : null))
  const avg = rollingMean(kg, 7)
  return days.map((day, i) => ({ day, kg: kg[i]!, avgKg: avg[i]! }))
}

/** Volume load: Σ reps × kg over sets with both (bodyweight-only sets add 0). */
export function workoutVolumeKg(w: Workout): number {
  let v = 0
  for (const e of w.exercises)
    for (const s of e.sets) if (s.reps && s.loadKg) v += s.reps * s.loadKg
  return Math.round(v)
}

const KNOWN: ReadonlySet<string> = new Set(MUSCLE_GROUPS)
/** Only the fixed muscle-group names reach charts and the model; anything else (e.g. from a
 * hand-edited backup) counts as "other". */
const knownGroup = (g: string) =>
  KNOWN.has(g.trim().toLowerCase()) ? g.trim().toLowerCase() : 'other'

/**
 * Working sets per muscle group (each set counts fully for each primary group listed, the usual
 * convention for weekly set counts) and volume load split evenly across the listed groups.
 */
export function muscleGroupTotals(workouts: Workout[]) {
  const sets: Record<string, number> = {}
  const volumeKg: Record<string, number> = {}
  for (const w of workouts)
    for (const e of w.exercises) {
      const groups = [...new Set(e.muscleGroups.map(knownGroup))]
      if (!groups.length) groups.push('other')
      for (const s of e.sets) {
        const vol = s.reps && s.loadKg ? (s.reps * s.loadKg) / groups.length : 0
        for (const g of groups) {
          sets[g] = (sets[g] ?? 0) + 1
          volumeKg[g] = (volumeKg[g] ?? 0) + vol
        }
      }
    }
  for (const g of Object.keys(volumeKg)) volumeKg[g] = Math.round(volumeKg[g]!)
  return { sets, volumeKg }
}

export interface PeriodStats {
  start: string
  end: string
  daysLogged: number
  days: number
  avgKcal: number | null
  avgProteinG: number | null
  avgCarbsG: number | null
  avgFatG: number | null
  /** Logged days at or above the protein target (when a target is set). */
  proteinTargetDays: number | null
  /** Logged days within ±10% of the calorie target (when set). */
  kcalOnTargetDays: number | null
  workouts: number
  workoutMinutes: number
  activeKcalLow: number
  activeKcalHigh: number
  byActivity: Record<string, number>
  setsByMuscle: Record<string, number>
  volumeKg: number
  /**
   * Mean weigh-in over the 7 calendar days before the period, and over the period itself
   * (non-overlapping windows, so the difference is a fair week-over-week change). Null if none.
   */
  weightPrevAvgKg: number | null
  weightAvgKg: number | null
}

/** Everything the weekly summary needs, computed in code (the model does no arithmetic). */
export function periodStats(
  start: number,
  days: number,
  data: { food: FoodEntry[]; workouts: Workout[]; weighIns: WeighIn[] },
  goals: { dailyKcal?: number; dailyProteinG?: number } = {},
): PeriodStats {
  const dayList = Array.from({ length: days }, (_, i) => addDays(start, i))
  const end = addDays(start, days)
  const inRange = (t: number) => t >= start && t < end
  const food = data.food.filter((e) => inRange(e.timestamp))
  const workouts = data.workouts.filter((w) => inRange(w.timestamp))
  const daily = dailySeries(dayList, food, workouts)
  const logged = daily.filter((d) => d.kcal !== null)

  const meanWeight = (from: number, to: number) => {
    const ws = data.weighIns.filter((w) => w.timestamp >= from && w.timestamp < to)
    return ws.length ? round(ws.reduce((a, w) => a + w.kg, 0) / ws.length, 2) : null
  }
  const byActivity: Record<string, number> = {}
  for (const w of workouts) {
    const k = w.activity ?? w.kind
    byActivity[k] = (byActivity[k] ?? 0) + 1
  }
  return {
    start: dayKey(start),
    end: dayKey(addDays(start, days - 1)),
    daysLogged: logged.length,
    days,
    avgKcal: meanOf(logged.map((d) => d.kcal)),
    avgProteinG: meanOf(logged.map((d) => d.proteinG)),
    avgCarbsG: meanOf(logged.map((d) => d.carbsG)),
    avgFatG: meanOf(logged.map((d) => d.fatG)),
    proteinTargetDays: goals.dailyProteinG
      ? logged.filter((d) => (d.proteinG ?? 0) >= goals.dailyProteinG!).length
      : null,
    kcalOnTargetDays: goals.dailyKcal
      ? logged.filter((d) => Math.abs((d.kcal ?? 0) - goals.dailyKcal!) <= goals.dailyKcal! * 0.1)
          .length
      : null,
    workouts: workouts.length,
    workoutMinutes: workouts.reduce((n, w) => n + w.durationMin, 0),
    activeKcalLow: workouts.reduce((n, w) => n + w.kcalLow, 0),
    activeKcalHigh: workouts.reduce((n, w) => n + w.kcalHigh, 0),
    byActivity,
    setsByMuscle: muscleGroupTotals(workouts).sets,
    volumeKg: workouts.reduce((n, w) => n + workoutVolumeKg(w), 0),
    weightPrevAvgKg: meanWeight(addDays(start, -7), start),
    weightAvgKg: meanWeight(start, end),
  }
}

export const DAY_FILTERS = [
  'all',
  'workout_days',
  'rest_days',
  'resistance_days',
  'cardio_days',
] as const
export type DayFilter = (typeof DAY_FILTERS)[number]

/**
 * Nutrition averages over the days in `days` that match `filter` (by the workouts logged that
 * day), using logged days only. Lets questions like "protein on lifting days" be answered by
 * code rather than by the model averaging rows.
 */
export function nutritionStats(
  days: number[],
  food: FoodEntry[],
  workouts: Workout[],
  filter: DayFilter = 'all',
  goals: { dailyKcal?: number; dailyProteinG?: number } = {},
) {
  const kinds = new Map<number, Set<string>>()
  for (const w of workouts) {
    const d = startOfDay(w.timestamp)
    if (!kinds.has(d)) kinds.set(d, new Set())
    kinds.get(d)!.add(w.kind)
  }
  const matches = (d: number) => {
    const k = kinds.get(d)
    switch (filter) {
      case 'all':
        return true
      case 'workout_days':
        return !!k
      case 'rest_days':
        return !k
      case 'resistance_days':
        return !!k?.has('resistance')
      case 'cardio_days':
        return !!k?.has('cardio')
    }
  }
  const matching = dailySeries(days, food, workouts).filter((p) => matches(p.day))
  const logged = matching.filter((p) => p.kcal !== null)
  const avg = (f: (p: DailyPoint) => number | null) => meanOf(logged.map(f))
  const sum = (f: (p: DailyPoint) => number | null) =>
    round(
      logged.reduce((n, p) => n + (f(p) ?? 0), 0),
      1,
    )
  const byKcal = [...logged].sort((a, b) => a.kcal! - b.kcal!)
  const lo = byKcal[0]
  const hi = byKcal[byKcal.length - 1]
  const avgKcal = avg((p) => p.kcal)
  const avgSodium = avg((p) => p.sodiumMg)
  return {
    daysInRange: days.length,
    daysMatchingFilter: matching.length,
    daysLogged: logged.length,
    avgKcal: avgKcal === null ? null : Math.round(avgKcal),
    avgProteinG: avg((p) => p.proteinG),
    avgCarbsG: avg((p) => p.carbsG),
    avgFatG: avg((p) => p.fatG),
    avgFiberG: avg((p) => p.fiberG),
    avgSodiumMg: avgSodium === null ? null : Math.round(avgSodium),
    totalKcal: Math.round(sum((p) => p.kcal)),
    totalProteinG: sum((p) => p.proteinG),
    totalCarbsG: sum((p) => p.carbsG),
    totalFatG: sum((p) => p.fatG),
    totalFiberG: sum((p) => p.fiberG),
    totalSodiumMg: Math.round(sum((p) => p.sodiumMg)),
    lowestKcalDay: lo ? { date: dayKey(lo.day), kcal: lo.kcal } : null,
    highestKcalDay: hi ? { date: dayKey(hi.day), kcal: hi.kcal } : null,
    /** Logged days at or above the protein target (null when no target is set). */
    proteinTargetDays: goals.dailyProteinG
      ? logged.filter((p) => (p.proteinG ?? 0) >= goals.dailyProteinG!).length
      : null,
    /** Logged days within ±10% of the calorie target (null when no target is set). */
    kcalOnTargetDays: goals.dailyKcal
      ? logged.filter((p) => Math.abs(p.kcal! - goals.dailyKcal!) <= goals.dailyKcal! * 0.1).length
      : null,
  }
}
