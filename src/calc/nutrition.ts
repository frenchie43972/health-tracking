import type { FoodItem } from '../schemas/records'
import { round } from './units'

/** Nutrients per 100 g, as published by USDA FoodData Central. */
export interface Per100g {
  kcal: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
  sodiumMg: number
}

export type NutrientTotals = Per100g

export const ZERO: NutrientTotals = {
  kcal: 0,
  proteinG: 0,
  carbsG: 0,
  fatG: 0,
  fiberG: 0,
  sodiumMg: 0,
}

/** Atwater general factors: 4 kcal/g protein, 4 kcal/g carbohydrate, 9 kcal/g fat. */
export function atwaterKcal(n: { proteinG: number; carbsG: number; fatG: number }): number {
  return 4 * n.proteinG + 4 * n.carbsG + 9 * n.fatG
}

/** Scale per-100 g values to a portion. Rounded for display/storage (kcal to 1, grams to 0.1). */
export function scalePer100g(per100: Per100g, grams: number): NutrientTotals {
  const f = Math.max(0, grams) / 100
  return {
    kcal: Math.round(per100.kcal * f),
    proteinG: round(per100.proteinG * f, 1),
    carbsG: round(per100.carbsG * f, 1),
    fatG: round(per100.fatG * f, 1),
    fiberG: round(per100.fiberG * f, 1),
    sodiumMg: Math.round(per100.sodiumMg * f),
  }
}

/** An item's nutrient density per 100 g, or null when it has no weight to derive it from. */
export function per100gOf(item: FoodItem): Per100g | null {
  if (item.grams <= 0) return null
  const f = 100 / item.grams
  return {
    kcal: item.kcal * f,
    proteinG: item.proteinG * f,
    carbsG: item.carbsG * f,
    fatG: item.fatG * f,
    fiberG: item.fiberG * f,
    sodiumMg: item.sodiumMg * f,
  }
}

/**
 * Set an item's grams, rescaling nutrients from a known density. Pass the density captured
 * before editing began, so passing through 0 g (clearing the field) doesn't lose it.
 */
export function withGrams(item: FoodItem, per100: Per100g | null, grams: number): FoodItem {
  if (!per100) return { ...item, grams }
  return { ...item, grams, ...scalePer100g(per100, grams) }
}

/** Rescale using the item's own current density (fine for one-off changes). */
export function rescaleItem(item: FoodItem, newGrams: number): FoodItem {
  return withGrams(item, per100gOf(item), newGrams)
}

export function sumItems(items: Pick<FoodItem, keyof NutrientTotals>[]): NutrientTotals {
  const t = items.reduce(
    (acc, i) => ({
      kcal: acc.kcal + i.kcal,
      proteinG: acc.proteinG + i.proteinG,
      carbsG: acc.carbsG + i.carbsG,
      fatG: acc.fatG + i.fatG,
      fiberG: acc.fiberG + i.fiberG,
      sodiumMg: acc.sodiumMg + i.sodiumMg,
    }),
    { ...ZERO },
  )
  return {
    kcal: Math.round(t.kcal),
    proteinG: round(t.proteinG, 1),
    carbsG: round(t.carbsG, 1),
    fatG: round(t.fatG, 1),
    fiberG: round(t.fiberG, 1),
    sodiumMg: Math.round(t.sodiumMg),
  }
}

/** Local-time [start, end) epoch-ms bounds of the day containing `t`. */
export function localDayBounds(t: number = Date.now()): [number, number] {
  const d = new Date(t)
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
  return [start, end]
}

/** Default meal from local time of day. */
export function mealForTime(t: number = Date.now()): 'breakfast' | 'lunch' | 'dinner' | 'snack' {
  const h = new Date(t).getHours()
  if (h >= 4 && h < 11) return 'breakfast'
  if (h >= 11 && h < 15) return 'lunch'
  if (h >= 17 && h < 22) return 'dinner'
  return 'snack'
}
