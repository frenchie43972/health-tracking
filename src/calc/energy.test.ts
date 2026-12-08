import { describe, expect, it } from 'vitest'
import { ageFromBirthYear, bmrMifflinStJeor, tdee } from './energy'

describe('energy', () => {
  it('computes Mifflin–St Jeor BMR', () => {
    // 10·80 + 6.25·180 − 5·40 + 5 = 800 + 1125 − 200 + 5 = 1730
    expect(bmrMifflinStJeor({ sex: 'male', kg: 80, cm: 180, age: 40 })).toBe(1730)
    // 10·60 + 6.25·165 − 5·30 − 161 = 600 + 1031.25 − 150 − 161 = 1320.25 → 1320
    expect(bmrMifflinStJeor({ sex: 'female', kg: 60, cm: 165, age: 30 })).toBe(1320)
  })

  it('applies activity factors', () => {
    expect(tdee(1730, 'sedentary')).toBe(2076)
    expect(tdee(1730, 'moderate')).toBe(2682) // 2681.5 → 2682
    expect(ageFromBirthYear(1986, new Date(2026, 11, 8))).toBe(40)
  })
})
