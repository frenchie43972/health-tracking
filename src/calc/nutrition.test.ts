import { describe, expect, it } from 'vitest'
import type { FoodItem } from '../schemas/records'
import {
  atwaterKcal,
  localDayBounds,
  mealForTime,
  rescaleItem,
  scalePer100g,
  sumItems,
} from './nutrition'

const item = (o: Partial<FoodItem>): FoodItem => ({
  name: 'x',
  quantity: 1,
  unit: 'serving',
  grams: 100,
  kcal: 100,
  proteinG: 10,
  carbsG: 10,
  fatG: 2,
  fiberG: 1,
  sodiumMg: 50,
  source: 'usda',
  confidence: 'high',
  assumptions: [],
  ...o,
})

describe('nutrition math', () => {
  it('scales per-100 g values to a portion', () => {
    // SR Legacy "Egg, whole, cooked, fried" per 100 g: 196 kcal, 13.6 P, 0.83 C, 14.8 F, 207 mg Na
    const egg = { kcal: 196, proteinG: 13.6, carbsG: 0.83, fatG: 14.8, fiberG: 0, sodiumMg: 207 }
    expect(scalePer100g(egg, 92)).toEqual({
      kcal: 180,
      proteinG: 12.5,
      carbsG: 0.8,
      fatG: 13.6,
      fiberG: 0,
      sodiumMg: 190,
    })
    expect(scalePer100g(egg, -5).kcal).toBe(0)
  })

  it('computes Atwater energy', () => {
    expect(atwaterKcal({ proteinG: 10, carbsG: 20, fatG: 5 })).toBe(165)
  })

  it('rescales an item when grams change, keeping density', () => {
    // 86 g, not 85: halving would land on x.5 and test the rounding mode instead of the math
    const r = rescaleItem(item({ grams: 170, kcal: 280, proteinG: 52.7 }), 86)
    expect(r.grams).toBe(86)
    expect(r.kcal).toBe(142)
    expect(r.proteinG).toBe(26.7)
    expect(rescaleItem(item({ grams: 0, kcal: 0 }), 50).grams).toBe(50)
  })

  it('sums items', () => {
    expect(sumItems([item({}), item({ kcal: 50.4, proteinG: 0.25 })])).toMatchObject({
      kcal: 150,
      proteinG: 10.3,
    })
    expect(sumItems([])).toMatchObject({ kcal: 0 })
  })

  it('derives local day bounds and meals', () => {
    const t = new Date(2026, 11, 8, 13, 30).getTime()
    const [s, e] = localDayBounds(t)
    expect(new Date(s).getHours()).toBe(0)
    expect(e - s).toBe(24 * 3600 * 1000)
    expect(mealForTime(new Date(2026, 0, 1, 7).getTime())).toBe('breakfast')
    expect(mealForTime(new Date(2026, 0, 1, 12).getTime())).toBe('lunch')
    expect(mealForTime(new Date(2026, 0, 1, 19).getTime())).toBe('dinner')
    expect(mealForTime(new Date(2026, 0, 1, 23).getTime())).toBe('snack')
  })

  it('switches meals exactly at the boundaries', () => {
    const at = (h: number, m = 0) => mealForTime(new Date(2026, 0, 1, h, m).getTime())
    expect([at(3, 59), at(4)]).toEqual(['snack', 'breakfast'])
    expect([at(10, 59), at(11)]).toEqual(['breakfast', 'lunch'])
    expect([at(14, 59), at(15)]).toEqual(['lunch', 'snack'])
    expect([at(16, 59), at(17)]).toEqual(['snack', 'dinner'])
    expect([at(21, 59), at(22)]).toEqual(['dinner', 'snack'])
  })

  it('gives zero nutrients for a zero-gram portion', () => {
    const per100 = { kcal: 200, proteinG: 10, carbsG: 5, fatG: 3, fiberG: 1, sodiumMg: 40 }
    expect(scalePer100g(per100, 0)).toEqual({
      kcal: 0,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sodiumMg: 0,
    })
  })
})

describe('withGrams', () => {
  it('keeps the original density when grams pass through 0 while editing', async () => {
    const { per100gOf, withGrams } = await import('./nutrition')
    const start = item({ grams: 170, kcal: 281, proteinG: 52.7 })
    const density = per100gOf(start)
    const cleared = withGrams(start, density, 0)
    expect(cleared.kcal).toBe(0)
    const retyped = withGrams(cleared, density, 86)
    expect(retyped.kcal).toBe(142)
    expect(per100gOf(item({ grams: 0 }))).toBeNull()
  })
})
