import { describe, expect, it } from 'vitest'
import type { FoodEntry, FoodItem } from '../schemas/records'
import { addDays, averageLogged, dailyTotals, daysAtOrAbove, lastDays, startOfDay } from './trends'

const item = (kcal: number, proteinG: number): FoodItem => ({
  name: 'x',
  quantity: 1,
  unit: 'serving',
  grams: 100,
  kcal,
  proteinG,
  carbsG: 0,
  fatG: 0,
  fiberG: 0,
  sodiumMg: 0,
  source: 'manual',
  confidence: 'high',
  assumptions: [],
})

describe('trends', () => {
  const today = startOfDay(new Date(2026, 11, 9, 15).getTime())
  const entry = (dayOffset: number, kcal: number, p: number): FoodEntry => ({
    id: `e${dayOffset}${kcal}`,
    timestamp: addDays(today, dayOffset) + 8 * 3600e3,
    meal: 'lunch',
    rawText: 'x',
    items: [item(kcal, p)],
  })

  it('lists local days ending today', () => {
    const days = lastDays(today + 5 * 3600e3, 7)
    expect(days).toHaveLength(7)
    expect(days[6]).toBe(today)
    expect(days[0]).toBe(addDays(today, -6))
  })

  it('totals calories and protein per day, null for unlogged days', () => {
    const days = lastDays(today, 3)
    const t = dailyTotals(days, [entry(0, 500, 40), entry(0, 300, 20.5), entry(-2, 1800, 90)])
    expect(t.map((d) => [d.kcal, d.proteinG])).toEqual([
      [1800, 90],
      [null, null],
      [800, 60.5],
    ])
    expect(averageLogged(t.map((d) => d.kcal))).toBe(1300)
    expect(averageLogged([null])).toBeNull()
    expect(
      daysAtOrAbove(
        t.map((d) => d.proteinG),
        60,
      ),
    ).toBe(2)
    expect(
      daysAtOrAbove(
        t.map((d) => d.proteinG),
        undefined,
      ),
    ).toBe(0)
  })
})
