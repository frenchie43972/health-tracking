import { describe, expect, it } from 'vitest'
import { cmToFeetInches, feetInchesToCm, gToOz, kgToLb, lbToKg, ozToG, round } from './units'

describe('units', () => {
  it('converts mass', () => {
    expect(round(lbToKg(185), 2)).toBe(83.91)
    expect(round(kgToLb(100), 1)).toBe(220.5)
    expect(round(ozToG(6), 1)).toBe(170.1)
    expect(round(gToOz(ozToG(3.5)), 6)).toBe(3.5)
  })

  it('converts height both ways', () => {
    expect(round(feetInchesToCm(5, 10), 1)).toBe(177.8)
    expect(cmToFeetInches(177.8)).toEqual({ feet: 5, inches: 10 })
    // rounding up to 12 inches carries into feet
    expect(cmToFeetInches(182.87)).toEqual({ feet: 6, inches: 0 })
  })
})
