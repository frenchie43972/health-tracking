import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../../calc/trends'
import { HealthDB } from '../../db/db'
import type { FoodEntry, Workout } from '../../schemas/records'
import { API_TOOLS, parseDay, runTool, type ToolContext } from './tools'

const monday = new Date(2026, 10, 2).getTime() // 2026-11-02
const at = (day: number, hour = 12) => addDays(monday, day) + hour * 3600e3

const meal = (day: number, kcal: number, proteinG: number, text = 'synthetic meal'): FoodEntry => ({
  id: `f${day}-${kcal}`,
  timestamp: at(day),
  meal: 'lunch',
  rawText: text,
  items: [
    {
      name: text,
      quantity: 1,
      unit: 'serving',
      grams: 300,
      kcal,
      proteinG,
      carbsG: 50,
      fatG: 20,
      fiberG: 5,
      sodiumMg: 500,
      source: 'llm-estimate',
      confidence: 'medium',
      assumptions: [],
    },
  ],
})
const lift = (day: number): Workout => ({
  id: `w${day}`,
  timestamp: at(day, 18),
  rawText: 'synthetic',
  kind: 'resistance',
  activity: 'resistance',
  label: 'Push day',
  durationMin: 50,
  intensity: 'moderate',
  met: 5,
  kcalLow: 200,
  kcalHigh: 330,
  assumptions: [],
  exercises: [
    { name: 'Bench press', muscleGroups: ['chest'], sets: Array(4).fill({ reps: 8, loadKg: 80 }) },
  ],
})

let db: HealthDB
let ctx: ToolContext
beforeEach(async () => {
  db = new HealthDB('test-chat-tools')
  await db.open()
  ctx = { db, units: 'metric', now: at(20) }
  await db.foodEntries.bulkAdd([
    meal(0, 2000, 160, 'chicken and rice'),
    meal(1, 2400, 100),
    meal(2, 2200, 150, 'Chicken salad'),
  ])
  await db.workouts.bulkAdd([lift(0), lift(2)])
  await db.weighIns.bulkAdd([
    { id: 'k1', timestamp: at(0, 7), kg: 82, source: 'manual' },
    { id: 'k2', timestamp: at(15, 7), kg: 81, source: 'manual' },
  ])
})
afterEach(async () => {
  await db.delete()
})

const call = async (name: string, input: unknown) => {
  const out = await runTool(name, input, ctx)
  return { ...out, data: out.isError ? null : JSON.parse(out.content) }
}

describe('chat tools', () => {
  it('are strict, with plain JSON schemas and no $schema key', () => {
    for (const t of API_TOOLS) {
      expect(t.strict).toBe(true)
      expect(t.input_schema).not.toHaveProperty('$schema')
      expect(t.input_schema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(JSON.stringify(t.input_schema)).not.toMatch(/"(minimum|maximum|format|pattern)"/)
    }
  })

  it('computes nutrition averages in code, filtered to lifting days', async () => {
    const all = await call('get_nutrition_summary', {
      start: '2026-11-01',
      end: '2026-11-30',
      days_filter: 'all',
      compare_start: null,
      compare_end: null,
    })
    expect(all.range).toEqual({ start: '2026-11-01', end: '2026-11-30' })
    expect(all.data).toMatchObject({
      daysInRange: 30,
      daysLogged: 3,
      avgKcal: 2200,
      totalProteinG: 410,
      highestKcalDay: { date: '2026-11-03', kcal: 2400 },
    })
    expect(all.data).not.toHaveProperty('comparison')
    const lifting = await call('get_nutrition_summary', {
      start: '2026-11-01',
      end: '2026-11-30',
      days_filter: 'resistance_days',
      compare_start: null,
      compare_end: null,
    })
    expect(lifting.data).toMatchObject({ daysLogged: 2, avgProteinG: 155, avgKcal: 2100 })
  })

  it('compares two ranges with the differences computed in code', async () => {
    await db.foodEntries.add(meal(-7, 1800, 100))
    const r = await call('get_nutrition_summary', {
      start: '2026-11-02',
      end: '2026-11-08',
      days_filter: 'all',
      compare_start: '2026-10-26',
      compare_end: '2026-11-01',
    })
    expect(r.data.comparison).toMatchObject({
      range: { start: '2026-10-26', end: '2026-11-01' },
      avgKcal: 1800,
      difference: { avgKcal: 400, avgProteinG: 36.7, daysLogged: 2 },
    })
    const half = await call('get_nutrition_summary', {
      start: '2026-11-02',
      end: '2026-11-08',
      days_filter: 'all',
      compare_start: '2026-10-26',
      compare_end: null,
    })
    expect(half.content).toMatch(/both compare_start and compare_end/)
  })

  it('searches food entries case-insensitively', async () => {
    const r = await call('get_food_entries', {
      start: '2026-11-02',
      end: '2026-11-08',
      search: 'chicken',
    })
    expect(r.data.matches).toBe(2)
    expect(r.data.totalsOverAllMatches).toMatchObject({
      kcal: 4200,
      proteinG: 310,
      daysWithMatch: 2,
    })
    expect(r.data.entries[0]).toMatchObject({ date: '2026-11-04', text: 'Chicken salad' })
  })

  it('summarizes workouts with sets in the person’s units', async () => {
    ctx.units = 'imperial'
    const r = await call('get_workouts', { start: '2026-11-02', end: '2026-11-08', activity: null })
    expect(r.data.summary).toMatchObject({
      workouts: 2,
      minutes: 100,
      activeKcal: '400-660',
      setsByMuscle: { chest: 8 },
    })
    expect(r.data.workouts[0].exercises).toEqual(['Bench press: 4×8 @ 176 lb'])
  })

  it('filters older workouts that only have a kind', async () => {
    const legacy: Workout = { ...lift(5), id: 'old', kind: 'cardio' }
    delete legacy.activity
    delete legacy.label
    await db.workouts.add({ ...legacy, exercises: [] })
    const r = await call('get_workouts', {
      start: '2026-11-02',
      end: '2026-11-08',
      activity: 'other',
    })
    expect(r.data.summary).toMatchObject({ workouts: 1, byActivity: { other: 1 } })
  })

  it('reports weight change from non-overlapping 7-day windows', async () => {
    const r = await call('get_weight', { start: '2026-11-02', end: '2026-11-17' })
    expect(r.data).toMatchObject({ unit: 'kg', first7DaysAvg: 82, last7DaysAvg: 81, change: -1 })
    expect(r.data).toMatchObject({
      firstWeighIn: { date: '2026-11-02', weight: 82 },
      lastWeighIn: { date: '2026-11-17', weight: 81 },
      changeFirstToLast: -1,
    })
    const short = await call('get_weight', { start: '2026-11-02', end: '2026-11-08' })
    expect(short.data.change).toBeNull()
    expect(short.data.changeFirstToLast).toBeNull() // a single weigh-in
  })

  it('gives an overview of what the log covers', async () => {
    const r = await call('get_overview', {})
    expect(r.data).toMatchObject({
      food: { count: 3, firstDate: '2026-11-02', lastDate: '2026-11-04' },
      workouts: { count: 2 },
      weighIns: { count: 2, firstDate: '2026-11-02', lastDate: '2026-11-17' },
      latestWeighIn: { date: '2026-11-17', weight: 81, unit: 'kg' },
    })
    expect(r.range).toBeUndefined()
  })

  it('turns bad input into errors the model can correct', async () => {
    expect(
      (await call('get_daily_totals', { start: '2026-11-31', end: '2026-12-01' })).content,
    ).toMatch(/not a real date/)
    expect(
      (await call('get_daily_totals', { start: '2026-11-10', end: '2026-11-01' })).content,
    ).toMatch(/before start/)
    expect(
      (await call('get_daily_totals', { start: '2025-01-01', end: '2026-11-01' })).content,
    ).toMatch(/longer than 93 days/)
    expect((await call('get_daily_totals', { start: 'last week' })).isError).toBe(true)
    expect((await call('drop_tables', {})).content).toMatch(/Unknown tool/)
  })

  it('reports a database failure as a tool error instead of failing the turn', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.close()
    const r = await call('get_daily_totals', { start: '2026-11-02', end: '2026-11-08' })
    expect(r).toMatchObject({ isError: true, content: expect.stringMatching(/database error/) })
    spy.mockRestore()
    await db.open()
  })

  it('parses local calendar dates', () => {
    expect(parseDay('2026-11-02')).toBe(monday)
    expect(() => parseDay('2026-2-1')).toThrow()
  })
})
