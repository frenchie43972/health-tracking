import { describe, expect, it } from 'vitest'
import type { FoodEntry, FoodItem, WeighIn, Workout } from '../schemas/records'
import {
  addDays,
  dailySeries,
  lastDays,
  meanOf,
  muscleGroupTotals,
  nutritionStats,
  periodStats,
  rollingMean,
  startOfWeek,
  weightSeries,
  workoutVolumeKg,
} from './trends'

const day0 = new Date(2026, 10, 2).getTime() // Mon 2 Nov 2026, local midnight
const at = (dayOffset: number, hour = 12) => addDays(day0, dayOffset) + hour * 3600 * 1000

const item = (kcal: number, proteinG: number): FoodItem => ({
  name: 'x',
  quantity: 1,
  unit: 'serving',
  grams: 100,
  kcal,
  proteinG,
  carbsG: 10,
  fatG: 5,
  fiberG: 0,
  sodiumMg: 0,
  source: 'manual',
  confidence: 'high',
  assumptions: [],
})
const food = (dayOffset: number, ...items: FoodItem[]): FoodEntry => ({
  id: `f${dayOffset}-${items.length}`,
  timestamp: at(dayOffset),
  meal: 'lunch',
  rawText: 'x',
  items,
})
const lift = (dayOffset: number): Workout => ({
  id: `w${dayOffset}`,
  timestamp: at(dayOffset, 18),
  rawText: 'x',
  kind: 'resistance',
  activity: 'resistance',
  durationMin: 50,
  intensity: 'moderate',
  met: 5,
  kcalLow: 200,
  kcalHigh: 330,
  assumptions: [],
  exercises: [
    {
      name: 'Bench press',
      muscleGroups: ['chest', 'triceps'],
      sets: [
        { reps: 8, loadKg: 80 },
        { reps: 8, loadKg: 80 },
      ],
    },
    { name: 'Dips', muscleGroups: ['triceps'], sets: [{ reps: 12 }] },
  ],
})
const weigh = (dayOffset: number, kg: number): WeighIn => ({
  id: `kg${dayOffset}`,
  timestamp: at(dayOffset, 7),
  kg,
  source: 'manual',
})

describe('calendar helpers', () => {
  it('finds Monday and walks calendar days', () => {
    expect(startOfWeek(at(3))).toBe(day0) // Thursday → Monday
    expect(startOfWeek(at(6))).toBe(day0) // Sunday → same week's Monday
    expect(lastDays(at(2), 3)).toEqual([day0, addDays(day0, 1), addDays(day0, 2)])
  })
})

describe('dailySeries', () => {
  it('sums food per day, leaves unlogged days null, and adds workout burns', () => {
    const days = lastDays(at(2), 3)
    const s = dailySeries(
      days,
      [food(0, item(500, 30), item(300, 20)), food(2, item(1800, 120))],
      [lift(0)],
    )
    expect(s.map((d) => d.kcal)).toEqual([800, null, 1800])
    expect(s[0]).toMatchObject({
      proteinG: 50,
      burnLow: 200,
      burnHigh: 330,
      burnMid: 265,
      workouts: 1,
    })
    expect(s[1]).toMatchObject({ burnMid: 0, workouts: 0 })
  })
})

describe('rolling and means', () => {
  it('averages only logged days', () => {
    expect(rollingMean([2000, null, 1000, 1500], 3)).toEqual([2000, 2000, 1500, 1250])
    expect(rollingMean([null, null], 7)).toEqual([null, null])
    expect(meanOf([1, null, 2])).toBe(1.5)
    expect(meanOf([])).toBeNull()
  })

  it('takes the last weigh-in per day and smooths it', () => {
    const days = lastDays(at(2), 3)
    const s = weightSeries(days, [
      weigh(0, 81),
      { ...weigh(0, 80.6), id: 'later', timestamp: at(0, 20) },
      weigh(2, 80),
    ])
    expect(s.map((d) => d.kg)).toEqual([80.6, null, 80])
    expect(s[2]!.avgKg).toBe(80.3)
  })
})

describe('training volume', () => {
  it('computes volume load and per-muscle set counts', () => {
    // 2 × 8 × 80 = 1280; dips are bodyweight → 0
    expect(workoutVolumeKg(lift(0))).toBe(1280)
    const t = muscleGroupTotals([lift(0)])
    expect(t.sets).toEqual({ chest: 2, triceps: 3 })
    expect(t.volumeKg).toEqual({ chest: 640, triceps: 640 })
  })
})

describe('periodStats', () => {
  it('summarizes a week for the AI from code-computed numbers', () => {
    const s = periodStats(
      day0,
      7,
      {
        food: [food(0, item(2000, 150)), food(1, item(2400, 100)), food(7, item(9999, 1))],
        workouts: [lift(0), lift(2)],
        weighIns: [weigh(-3, 82), weigh(0, 81), weigh(6, 80)],
      },
      { dailyKcal: 2200, dailyProteinG: 140 },
    )
    expect(s).toMatchObject({
      start: '2026-11-02',
      end: '2026-11-08',
      daysLogged: 2,
      avgKcal: 2200,
      avgProteinG: 125,
      proteinTargetDays: 1,
      kcalOnTargetDays: 2, // 2000 and 2400 are both within ±220
      workouts: 2,
      workoutMinutes: 100,
      activeKcalLow: 400,
      activeKcalHigh: 660,
      volumeKg: 2560,
      setsByMuscle: { chest: 4, triceps: 6 },
      weightPrevAvgKg: 82, // the 7 days before: day −3 only
      weightAvgKg: 80.5, // days 0 and 6
    })
  })
})

describe('nutritionStats', () => {
  const days = Array.from({ length: 4 }, (_, i) => addDays(day0, i))
  const data = {
    food: [food(0, item(2000, 150)), food(1, item(2400, 100)), food(2, item(1800, 120))],
    workouts: [lift(0), { ...lift(2), kind: 'cardio' as const }],
  }
  it('averages logged days only, filtered by the workouts done that day', () => {
    expect(nutritionStats(days, data.food, data.workouts)).toMatchObject({
      daysInRange: 4,
      daysMatchingFilter: 4,
      daysLogged: 3, // day 3 has no food
      avgKcal: 2067, // (2000 + 2400 + 1800) / 3
      lowestKcalDay: { date: '2026-11-04', kcal: 1800 },
      highestKcalDay: { date: '2026-11-03', kcal: 2400 },
      totalKcal: 6200,
      totalProteinG: 370,
      proteinTargetDays: null,
    })
    expect(
      nutritionStats(days, data.food, data.workouts, 'all', {
        dailyKcal: 2000,
        dailyProteinG: 120,
      }),
    ).toMatchObject({ proteinTargetDays: 2, kcalOnTargetDays: 2 }) // 150 & 120 g; 2000 & 1800 kcal
    expect(nutritionStats(days, data.food, data.workouts, 'resistance_days')).toMatchObject({
      daysMatchingFilter: 1,
      daysLogged: 1,
      avgProteinG: 150,
    })
    expect(nutritionStats(days, data.food, data.workouts, 'workout_days').daysLogged).toBe(2)
    expect(nutritionStats(days, data.food, data.workouts, 'rest_days')).toMatchObject({
      daysMatchingFilter: 2, // days 1 and 3
      daysLogged: 1,
      avgKcal: 2400,
    })
    expect(nutritionStats(days, [], data.workouts, 'cardio_days')).toMatchObject({
      daysLogged: 0,
      avgKcal: null,
      highestKcalDay: null,
      totalKcal: 0,
    })
  })
})
