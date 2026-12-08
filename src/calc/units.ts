/** Exact conversion factors (international avoirdupois pound / inch). */
export const KG_PER_LB = 0.45359237
export const CM_PER_IN = 2.54
export const G_PER_OZ = 28.349523125

export const lbToKg = (lb: number): number => lb * KG_PER_LB
export const kgToLb = (kg: number): number => kg / KG_PER_LB
export const ozToG = (oz: number): number => oz * G_PER_OZ
export const gToOz = (g: number): number => g / G_PER_OZ

export function feetInchesToCm(feet: number, inches: number): number {
  return (feet * 12 + inches) * CM_PER_IN
}

export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalIn = cm / CM_PER_IN
  let feet = Math.floor(totalIn / 12)
  let inches = Math.round((totalIn - feet * 12) * 10) / 10
  if (inches >= 12) {
    feet += 1
    inches -= 12
  }
  return { feet, inches }
}

/** Grams for a weight unit (g, oz, lb, kg and spellings), or undefined for anything else (incl. fl oz). */
export function massUnitToGrams(quantity: number, unit: string): number | undefined {
  const u = unit.trim().toLowerCase().replace(/\.$/, '')
  if (['g', 'gram', 'grams', 'gm'].includes(u)) return quantity
  if (['oz', 'ounce', 'ounces'].includes(u)) return ozToG(quantity)
  if (['lb', 'lbs', 'pound', 'pounds'].includes(u)) return lbToKg(quantity) * 1000
  if (['kg', 'kilogram', 'kilograms'].includes(u)) return quantity * 1000
  return undefined
}

/** Kilometres for a distance in km, mi, m or yd (international mile/yard). */
export function distanceToKm(value: number, unit: 'km' | 'mi' | 'm' | 'yd'): number {
  switch (unit) {
    case 'km':
      return value
    case 'mi':
      return value * 1.609344
    case 'm':
      return value / 1000
    case 'yd':
      return (value * 0.9144) / 1000
  }
}

export const round = (n: number, places = 1): number => {
  const f = 10 ** places
  return Math.round(n * f) / f
}
