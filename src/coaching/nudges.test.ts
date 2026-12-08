import { describe, expect, it } from 'vitest'
import type { GoalProgress } from '../calc/goals'
import { nudges } from './nudges'

const base = (): GoalProgress => ({
  today: { kcal: 1200, proteinG: 90, kcalTarget: 2200, proteinTarget: 150 },
  week: {
    start: '2026-11-02',
    daysElapsed: 4,
    daysLeft: 3,
    daysLogged: 4,
    avgKcal: 2100,
    avgProteinG: 140,
    proteinTargetDays: 2,
    kcalOnTargetDays: 2,
    workouts: 2,
    workoutsTarget: 4,
  },
  recentWeeks: [],
  weight: {
    latestKg: 80,
    daysSinceWeighIn: 1,
    avg7Kg: 80,
    trend: { kgPerWeek: -0.4, weighInDays: 8, spanDays: 21 },
    targetKg: 75,
    plannedPerWeekKg: -0.5,
    toGoKg: -5,
    targetBmi: 23.1,
  },
})
const at = (hour: number) => new Date(2026, 10, 5, hour).getTime()
const ids = (p: GoalProgress, hour: number) => nudges(p, 'imperial', at(hour)).map((n) => n.id)

describe('nudges', () => {
  it('mentions a protein shortfall only from the afternoon', () => {
    expect(ids(base(), 10)).not.toContain('protein-short')
    const n = nudges(base(), 'imperial', at(15)).find((x) => x.id === 'protein-short')
    expect(n?.text).toBe("You're 60 g short of your protein target today.")
  })

  it('celebrates hit targets', () => {
    const p = base()
    p.today.proteinG = 155
    p.week.workouts = 4
    expect(ids(p, 9)).toEqual(expect.arrayContaining(['protein-hit', 'workouts-hit']))
  })

  it('flags calories over target, and a very light day only in the evening', () => {
    const over = base()
    over.today.kcal = 2700
    expect(nudges(over, 'imperial', at(13)).find((n) => n.id === 'kcal-over')?.text).toMatch(
      /about 500 kcal over/,
    )
    expect(ids(base(), 13)).not.toContain('kcal-light')
    expect(ids(base(), 20)).toContain('kcal-light') // 1200 < 60% of 2200
  })

  it('counts workouts left in the week', () => {
    const n = nudges(base(), 'imperial', at(12)).find((x) => x.id === 'workouts-left')
    expect(n?.text).toBe('2 of 4 workouts this week; 2 to go with 4 days left including today.')
    const early = base()
    early.week.daysElapsed = 2
    expect(ids(early, 12)).not.toContain('workouts-left')
  })

  it('asks for a weigh-in and flags fast loss in the person’s units', () => {
    const p = base()
    p.weight.daysSinceWeighIn = 9
    p.weight.trend = { kgPerWeek: -1.2, weighInDays: 6, spanDays: 20 } // > 1% of 80 kg
    const out = nudges(p, 'imperial', at(12))
    expect(out.find((n) => n.id === 'weigh-in')?.text).toMatch(/No weigh-in for 9 days/)
    expect(out.find((n) => n.id === 'fast-loss')?.text).toMatch(/about 2.6 lb a week/)
    expect(ids(base(), 12)).not.toContain('fast-loss')
  })

  it('stays quiet without goals', () => {
    const p = base()
    p.today.kcalTarget = null
    p.today.proteinTarget = null
    p.week.workoutsTarget = null
    p.weight.targetKg = null
    p.weight.plannedPerWeekKg = null
    p.weight.trend = null
    expect(nudges(p, 'metric', at(21))).toEqual([])
  })

  it('says nothing about protein when nothing is logged today', () => {
    const p = base()
    p.today.proteinG = null
    p.today.kcal = null
    expect(ids(p, 16)).not.toContain('protein-short')
    expect(ids(p, 21)).not.toContain('kcal-light')
  })

  it('flags calories only when more than 10% over', () => {
    const p = base()
    p.today.kcal = 2420 // exactly +10%
    expect(ids(p, 12)).not.toContain('kcal-over')
    p.today.kcal = 2421
    expect(ids(p, 12)).toContain('kcal-over')
  })

  it('celebrates reaching a target weight, but not an underweight one', () => {
    const p = base()
    p.weight.toGoKg = -0.49
    expect(ids(p, 12)).toContain('weight-reached')
    p.weight.toGoKg = -0.5
    expect(ids(p, 12)).not.toContain('weight-reached')
    p.weight.toGoKg = 0.2
    p.weight.targetBmi = 17.9
    expect(ids(p, 12)).not.toContain('weight-reached')
  })
})
