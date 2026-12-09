import type { FoodEntry } from '../schemas/records'
import { sumItems } from './nutrition'

/**
 * Pure day math for Today and History. Days are local calendar days; a day with no food
 * entries is "not logged" (null), not "ate zero", so averages only use logged days.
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

/** The `count` local day starts ending with the day containing `end`. */
export function lastDays(end: number, count: number): number[] {
  const last = startOfDay(end)
  return Array.from({ length: count }, (_, i) => addDays(last, i - count + 1))
}

export interface DayTotals {
  day: number
  /** null when nothing was logged that day. */
  kcal: number | null
  proteinG: number | null
}

/** Calories and protein per day, for the given day starts. */
export function dailyTotals(days: number[], food: FoodEntry[]): DayTotals[] {
  const byDay = new Map<number, FoodEntry[]>()
  for (const e of food) {
    const d = startOfDay(e.timestamp)
    byDay.set(d, [...(byDay.get(d) ?? []), e])
  }
  return days.map((day) => {
    const entries = byDay.get(day)
    if (!entries?.length) return { day, kcal: null, proteinG: null }
    const t = sumItems(entries.flatMap((e) => e.items))
    return { day, kcal: t.kcal, proteinG: t.proteinG }
  })
}

/** Mean of the logged (non-null) values, rounded; null if none. */
export function averageLogged(values: (number | null)[]): number | null {
  const logged = values.filter((v): v is number => v !== null)
  if (logged.length === 0) return null
  return Math.round(logged.reduce((a, b) => a + b, 0) / logged.length)
}

/** Logged days that reached the target (≥ target). */
export function daysAtOrAbove(values: (number | null)[], target: number | undefined): number {
  if (!target) return 0
  return values.filter((v) => v !== null && v >= target).length
}
