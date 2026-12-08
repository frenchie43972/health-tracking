import { describe, expect, it } from 'vitest'
import type { FoodEntry, WeighIn, Workout } from '../schemas/records'
import { goalProgress, suggestedCalorieTarget, weightTrendPerWeek } from './goals'
import { addDays } from './trends'

// Thursday 2026-11-05, 15:00 local; the week started Monday 2026-11-02.
const monday = new Date(2026, 10, 2).getTime()
const now = addDays(monday, 3) + 15 * 3600e3
const at = (day: number, hour = 12) => addDays(monday, day) + hour * 3600e3
const meal = (day: number, kcal: number, proteinG: number): FoodEntry => ({
  id: `f${day}-${kcal}`,
  timestamp: at(day),
  meal: 'lunch',
  rawText: 'x',
  items: [
    {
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
    },
  ],
})
const workout = (day: number): Workout => ({
  id: `w${day}`,
  timestamp: at(day, 18),
  rawText: 'x',
  kind: 'resistance',
  durationMin: 45,
  exercises: [],
  intensity: 'moderate',
  met: 5,
  kcalLow: 200,
  kcalHigh: 300,
  assumptions: [],
})
const weigh = (day: number, kg: number): WeighIn => ({
  id: `k${day}`,
  timestamp: at(day, 7),
  kg,
  source: 'manual',
})

describe('suggestedCalorieTarget', () => {
  const base = { maintenanceKcal: 2600, bmrKcal: 1700, sex: 'male' as const }
  it('applies ~7700 kcal per kg spread over the week, for loss and gain', () => {
    // −0.5 kg/week → −550 kcal/day; +0.5 → +550
    expect(suggestedCalorieTarget({ ...base, weeklyChangeKg: -0.5 })).toEqual({
      kcal: 2050,
      dailyAdjustment: -550,
      floored: false,
    })
    expect(suggestedCalorieTarget({ ...base, weeklyChangeKg: 0.5 }).kcal).toBe(3150)
  })
  it('never goes below resting energy, rounding up at the floor', () => {
    expect(
      suggestedCalorieTarget({
        maintenanceKcal: 2000,
        bmrKcal: 1534,
        weeklyChangeKg: -1,
        sex: 'male',
      }),
    ).toEqual({ kcal: 1540, dailyAdjustment: -1100, floored: true })
  })
  it('never goes below the supervised-diet threshold for the person’s sex', () => {
    // 45 kg, 150 cm, 70 y woman: BMR ≈ 876, maintenance ≈ 1050; −1 kg/week would be ≈ −50.
    expect(
      suggestedCalorieTarget({
        maintenanceKcal: 1050,
        bmrKcal: 876,
        weeklyChangeKg: -1,
        sex: 'female',
      }),
    ).toMatchObject({ kcal: 1200, floored: true })
    expect(
      suggestedCalorieTarget({
        maintenanceKcal: 1900,
        bmrKcal: 1400,
        weeklyChangeKg: -0.75,
        sex: 'male',
      }),
    ).toMatchObject({ kcal: 1500, floored: true })
  })
})

describe('weightTrendPerWeek', () => {
  it('fits a slope over the last 4 weeks', () => {
    // −0.1 kg/day exactly → −0.7 kg/week
    const ws = [0, 5, 10, 15, 20].map((d) => weigh(d - 18, 80 - d * 0.1))
    expect(weightTrendPerWeek(ws, now)).toEqual({ kgPerWeek: -0.7, weighInDays: 5, spanDays: 20 })
  })
  it('uses the last weigh-in of each day and whole calendar days', () => {
    const ws = [0, 5, 10, 15, 20].map((d) => weigh(d - 18, 80 - d * 0.1))
    // An earlier, heavier reading the same morning as the last point is ignored.
    ws.push({ ...weigh(2, 85), id: 'early', timestamp: at(2, 5) })
    expect(weightTrendPerWeek(ws, now)?.kgPerWeek).toBe(-0.7)
  })

  it('counts a 14-day span across a DST change', () => {
    // US spring-forward 2026-03-08: Mar 1 → Mar 15 is 14 calendar days but 13d 23h elapsed
    // in zones with DST. Rounding to whole days keeps the span at 14 everywhere.
    const day = (d: number) => new Date(2026, 2, d, 7).getTime()
    const ws = [1, 5, 10, 15].map((d, i) => ({
      id: `d${d}`,
      timestamp: day(d),
      kg: 80 - i * 0.2,
      source: 'manual' as const,
    }))
    expect(weightTrendPerWeek(ws, new Date(2026, 2, 15, 12).getTime())?.spanDays).toBe(14)
  })

  it('needs 4 weigh-in days spanning 2 weeks', () => {
    expect(
      weightTrendPerWeek(
        [0, 1, 2, 3, 4].map((d) => weigh(d - 2, 80)),
        now,
      ),
    ).toBeNull()
    expect(weightTrendPerWeek([weigh(-20, 80), weigh(0, 79), weigh(1, 79)], now)).toBeNull()
  })
})

describe('goalProgress', () => {
  it('tracks today, the week so far, recent weeks and weight', () => {
    const p = goalProgress(
      now,
      { dailyKcal: 2200, dailyProteinG: 150, workoutsPerWeek: 4, targetWeightKg: 75 },
      {
        food: [meal(0, 2100, 160), meal(1, 2600, 120), meal(3, 900, 60), meal(3, 500, 30)],
        workouts: [workout(0), workout(2), workout(-3), workout(-10), workout(-11)],
        weighIns: [weigh(-1, 80.4), weigh(1, 80), weigh(3, 79.6)],
      },
    )
    expect(p.today).toEqual({ kcal: 1400, proteinG: 90, kcalTarget: 2200, proteinTarget: 150 })
    expect(p.week).toMatchObject({
      start: '2026-11-02',
      daysElapsed: 4,
      daysLeft: 3,
      daysLogged: 3,
      proteinTargetDays: 1,
      kcalOnTargetDays: 1, // 2100 only (2600 and 1400 are outside ±10%)
      workouts: 2,
      workoutsTarget: 4,
    })
    expect(p.recentWeeks.map((w) => w.workouts)).toEqual([0, 0, 2, 1])
    expect(p.weight).toMatchObject({
      targetBmi: null, // no height given
      latestKg: 79.6,
      daysSinceWeighIn: 0,
      avg7Kg: 80, // weigh-ins from the last 7 days: 80.4, 80, 79.6
      toGoKg: -5,
      trend: null,
    })
  })

  it('averages one weigh-in per day and reports target BMI when height is known', () => {
    const p = goalProgress(
      now,
      { targetWeightKg: 50 },
      {
        food: [],
        workouts: [],
        weighIns: [weigh(1, 80), { ...weigh(3, 70), id: 'a', timestamp: at(3, 6) }, weigh(3, 78)],
      },
      { heightCm: 175 },
    )
    expect(p.weight.avg7Kg).toBe(79) // (80 + 78) / 2; the 6 am reading on day 3 is superseded
    expect(p.weight.targetBmi).toBe(16.3)
  })

  it('is empty without goals or data', () => {
    const p = goalProgress(now, {}, { food: [], workouts: [], weighIns: [] })
    expect(p.today).toEqual({ kcal: null, proteinG: null, kcalTarget: null, proteinTarget: null })
    expect(p.weight).toMatchObject({
      toGoKg: null,
      trend: null,
      daysSinceWeighIn: null,
      avg7Kg: null,
    })
  })
})
