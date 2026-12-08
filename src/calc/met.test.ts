import { describe, expect, it } from 'vitest'
import { burnUncertainty, chooseMet, estimateBurn, estimateLiftingMinutes } from './met'

describe('chooseMet', () => {
  it('uses intensity levels from the Compendium table', () => {
    expect(chooseMet('resistance', 'light').met).toBe(3.5)
    expect(chooseMet('resistance', 'moderate').met).toBe(5.0)
    expect(chooseMet('resistance', 'vigorous').met).toBe(6.0)
    expect(chooseMet('resistance', 'vigorous').ref).toMatch(/02050/)
  })

  it('uses pace for running, interpolating between Compendium speeds', () => {
    // 5 km in 27 min = 11.11 km/h = 6.904 mph → between 6.7 (10.5) and 7.0 (11.0) → 10.84
    const c = chooseMet('running', 'moderate', { distanceKm: 5, durationMin: 27 })
    expect(c.fromPace).toBe(true)
    expect(c.met).toBe(10.8)
    // exact table row: 6 mph = 10 min/mile
    expect(chooseMet('running', 'light', { distanceKm: 1.609344, durationMin: 10 }).met).toBe(9.8)
  })

  it('interpolates walking and cycling speeds', () => {
    // 3.25 mph walking: between 3.0 (3.5) and 3.5 (4.3) → 3.9
    expect(
      chooseMet('walking', 'light', { distanceKm: 3.25 * 1.609344, durationMin: 60 }).met,
    ).toBe(3.9)
    // 20 km in 60 min = 12.43 mph: between 10.95 (6.8) and 12.95 (8.0) → 7.69 → 7.7
    expect(chooseMet('cycling', 'light', { distanceKm: 20, durationMin: 60 }).met).toBe(7.7)
    // no jump at the old 10 mph band edge
    const at = (mph: number) =>
      chooseMet('cycling', 'light', { distanceKm: mph * 1.609344, durationMin: 60 }).met
    expect(Math.abs(at(10.01) - at(9.99))).toBeLessThan(0.1)
  })

  it('clamps fast-but-plausible speeds and ignores implausible ones with a note', () => {
    // 14.5 mph run is plausible but past the table: clamped to the 14 mph value (23.0)
    expect(
      chooseMet('running', 'moderate', { distanceKm: 14.5 * 1.609344, durationMin: 60 }).met,
    ).toBe(23.0)
    // a 2 mph "run" is implausible: intensity is used and the reason is reported
    const slow = chooseMet('running', 'moderate', { distanceKm: 3.2, durationMin: 60 })
    expect(slow).toMatchObject({ met: 9.8, fromPace: false })
    expect(slow.paceIgnored).toMatch(/looks off/)
    // activities without a pace table ignore distance silently
    expect(
      chooseMet('rowing', 'moderate', { distanceKm: 5, durationMin: 20 }).paceIgnored,
    ).toBeUndefined()
  })

  it('cites the corrected Compendium codes', () => {
    const codes = (a: Parameters<typeof chooseMet>[0]) =>
      (['light', 'moderate', 'vigorous'] as const).map((i) => chooseMet(a, i).ref.slice(0, 5))
    expect(codes('resistance')).toEqual(['02054', '02052', '02050'])
    expect(codes('running')).toEqual(['12020', '12050', '12090'])
    expect(codes('hiking')).toEqual(['17082', '17080', '17035'])
    expect(codes('cycling')).toEqual(['01019', '01015', '01040'])
    expect(codes('cycling_stationary')).toEqual(['02014', '02010', '02011'])
    expect(codes('swimming')).toEqual(['18240', '18290', '18230'])
    expect(codes('circuit')).toEqual(['02035', '02035', '02040'])
  })
})

describe('estimateBurn', () => {
  it('computes active kcal = (MET − 1) × kg × h, as a range', () => {
    // vigorous lifting, 60 min, 80 kg: (6 − 1) × 80 × 1 = 400; ±25% → 300–500
    expect(
      estimateBurn({
        activity: 'resistance',
        intensity: 'vigorous',
        durationMin: 60,
        durationStated: true,
        weightKg: 80,
      }),
    ).toMatchObject({ met: 6, kcalMid: 400, kcalLow: 300, kcalHigh: 500 })
  })

  it('narrows the range for paced cardio and widens it for estimated durations', () => {
    // 5 km / 27 min, 80 kg: (10.8 − 1) × 80 × 0.45 = 352.8 → 355; ±15% → 299.9→300, 405.7→405
    const run = estimateBurn({
      activity: 'running',
      intensity: 'moderate',
      durationMin: 27,
      durationStated: true,
      weightKg: 80,
      distanceKm: 5,
    })
    expect(run).toMatchObject({ kcalMid: 355, kcalLow: 300, kcalHigh: 405 })
    expect(burnUncertainty('running', true, true)).toBeCloseTo(0.15)
    expect(burnUncertainty('cycling', true, true)).toBeCloseTo(0.2)
    expect(burnUncertainty('resistance', false, false)).toBeCloseTo(0.4)
  })

  it('is zero for zero duration and refuses to estimate without a body weight', () => {
    const z = estimateBurn({
      activity: 'yoga',
      intensity: 'light',
      durationMin: 0,
      durationStated: true,
      weightKg: 70,
    })
    expect([z.kcalLow, z.kcalHigh]).toEqual([0, 0])
    expect(() =>
      estimateBurn({
        activity: 'walking',
        intensity: 'light',
        durationMin: 30,
        durationStated: true,
        weightKg: 0,
      }),
    ).toThrow(/Body weight/)
  })

  it('estimates lifting duration from sets', () => {
    expect(estimateLiftingMinutes(15)).toBe(50)
    expect(estimateLiftingMinutes(0)).toBe(0)
  })
})
