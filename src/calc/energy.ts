import type { ActivityLevel, Sex } from '../schemas/records'

/**
 * Resting energy (BMR) by the Mifflin–St Jeor equation:
 * Mifflin MD et al. "A new predictive equation for resting energy expenditure in healthy
 * individuals." Am J Clin Nutr 1990;51(2):241–247.
 *   men:   10·kg + 6.25·cm − 5·age + 5
 *   women: 10·kg + 6.25·cm − 5·age − 161
 */
export function bmrMifflinStJeor(p: { sex: Sex; kg: number; cm: number; age: number }): number {
  const base = 10 * p.kg + 6.25 * p.cm - 5 * p.age
  return Math.round(base + (p.sex === 'male' ? 5 : -161))
}

/**
 * Conventional activity multipliers for TDEE = BMR × factor (McArdle, Katch & Katch, Exercise
 * Physiology; originally paired with Harris–Benedict and now commonly used with Mifflin–St Jeor).
 * Population estimates; individual needs vary. These factors already include habitual exercise,
 * so don't add logged workout calories on top of a TDEE above "sedentary".
 */
export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
}

export function tdee(bmr: number, level: ActivityLevel): number {
  return Math.round(bmr * ACTIVITY_FACTORS[level])
}

/** Age in years from a birth year only (may be one year high before the birthday; ~5 kcal of BMR). */
export function ageFromBirthYear(birthYear: number, now = new Date()): number {
  return Math.max(0, now.getFullYear() - birthYear)
}
