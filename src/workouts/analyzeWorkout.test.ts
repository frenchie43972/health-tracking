import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { WorkoutParse } from '../ai/prompts/workout'
import { analyzeWorkout, burnFor, toDraft, toDrafts, toWorkoutRecord } from './analyzeWorkout'

type Seg = WorkoutParse['segments'][number]
const seg = (o: Partial<Seg>): Seg => ({
  activity: 'resistance',
  label: 'Push day',
  intensity: 'moderate',
  durationMin: null,
  estimatedDurationMin: null,
  distance: null,
  distanceUnit: null,
  paceSec: null,
  paceUnit: null,
  laps: null,
  lapLength: null,
  lapUnit: null,
  exercises: [],
  assumptions: [],
  ...o,
})

const push = seg({
  durationMin: 50,
  exercises: [
    {
      name: 'Bench press',
      muscleGroups: ['chest', 'triceps'],
      setGroups: [
        { sets: 4, reps: 8, load: 185, loadUnit: 'lb', bodyweight: false, durationSec: null },
      ],
    },
    {
      name: 'Dips',
      muscleGroups: ['triceps'],
      setGroups: [
        { sets: 3, reps: 12, load: null, loadUnit: null, bodyweight: true, durationSec: null },
      ],
    },
  ],
})

function fakeAi(output: WorkoutParse) {
  const parse = vi.fn().mockResolvedValue({
    model: 'claude-haiku-5-5',
    stop_reason: 'end_turn',
    usage: {},
    parsed_output: output,
  })
  return {
    parse,
    ai: {
      client: { messages: { parse } } as unknown as Anthropic,
      route: { model: 'claude-haiku-5-5' as const, effort: 'low' as const },
    },
  }
}

describe('toDraft', () => {
  it('expands set groups and converts lb to kg in code', () => {
    const d = toDraft(push)
    expect(d.exercises[0]!.sets).toHaveLength(4)
    // 185 lb × 0.45359237 = 83.91 → 83.9 kg
    expect(d.exercises[0]!.sets[0]).toEqual({ reps: 8, loadKg: 83.9 })
    expect(d.exercises[1]!.sets[0]).toEqual({ reps: 12 })
    expect(d).toMatchObject({ durationMin: 50, durationStated: true })
  })

  it('estimates lifting duration from the set count when not stated', () => {
    const d = toDraft({ ...push, durationMin: null })
    // 7 sets × 3 + 5 = 26
    expect(d).toMatchObject({ durationMin: 26, durationStated: false })
    expect(d.durationNote).toMatch(/7 sets/)
  })

  it("uses the model's estimate for unstated cardio, and converts distance", () => {
    const d = toDraft(
      seg({
        activity: 'running',
        label: 'Run',
        estimatedDurationMin: 30,
        distance: 3,
        distanceUnit: 'mi',
      }),
    )
    expect(d).toMatchObject({ durationMin: 30, durationStated: false })
    expect(d.distanceKm).toBeCloseTo(4.828, 3)
  })
})

describe('burn and record', () => {
  it('uses pace only when the duration was stated', () => {
    const stated = toDraft(
      seg({ activity: 'running', durationMin: 27, distance: 5, distanceUnit: 'km' }),
    )
    expect(burnFor(stated, 80).metRef).toMatch(/running at/)
    const guessed = toDraft(
      seg({ activity: 'running', estimatedDurationMin: 27, distance: 5, distanceUnit: 'km' }),
    )
    expect(burnFor(guessed, 80).metRef).not.toMatch(/running at/)
  })

  it('builds a validated record with the burn computed in code', () => {
    const w = toWorkoutRecord(toDraft(push), {
      id: 'w1',
      timestamp: 1,
      rawText: 'push day',
      weightKg: 80,
      modelId: 'claude-haiku-5-5',
      promptVersion: 'workout-v1',
    })
    // moderate resistance MET 5: (5 − 1) × 80 × 50/60 = 266.7 → 265; ±25% → 200 / 335
    expect(w).toMatchObject({
      kind: 'resistance',
      activity: 'resistance',
      met: 5,
      kcalLow: 200,
      kcalHigh: 335,
      weightKg: 80,
      durationStated: true,
    })
  })
})

describe('analyzeWorkout', () => {
  it('returns drafts with the model and prompt version', async () => {
    const { ai, parse } = fakeAi({ sessionDurationMin: null, segments: [push], note: null })
    const r = await analyzeWorkout('push day…', { ai })
    expect(r).toMatchObject({ modelId: 'claude-haiku-5-5', promptVersion: 'workout-v1' })
    expect(r.drafts).toHaveLength(1)
    expect(parse.mock.calls[0]![0].model).toBe('claude-haiku-5-5')
  })

  it('handles non-exercise input', async () => {
    const { ai } = fakeAi({ sessionDurationMin: null, segments: [], note: 'Not a workout.' })
    expect(await analyzeWorkout('lunch', { ai })).toMatchObject({
      drafts: [],
      note: 'Not a workout.',
    })
  })
})

describe('code-side derivations', () => {
  it('derives duration from pace × distance and treats it as stated', () => {
    // 4 mi at 8:30/mi = 34 min
    const d = toDraft(
      seg({ activity: 'running', distance: 4, distanceUnit: 'mi', paceSec: 510, paceUnit: 'mi' }),
    )
    expect(d).toMatchObject({ durationMin: 34, durationStated: true })
    expect(d.durationNote).toMatch(/pace/)
    expect(burnFor(d, 80).metRef).toMatch(/running at 7.1 mph/)
  })

  it('derives distance from laps', () => {
    const d = toDraft(
      seg({ activity: 'swimming', durationMin: 30, laps: 40, lapLength: 25, lapUnit: 'm' }),
    )
    expect(d.distanceKm).toBeCloseTo(1, 6)
  })

  it('reads unitless loads in the written unit, else the profile unit, and says so', () => {
    const lift = (loadUnit: 'kg' | 'lb' | null) => ({
      name: 'Squat',
      muscleGroups: ['quads' as const],
      setGroups: [{ sets: 1, reps: 5, load: 100, loadUnit, bodyweight: false, durationSec: null }],
    })
    const metric = toDrafts(
      { sessionDurationMin: null, segments: [seg({ exercises: [lift(null)] })], note: null },
      'metric',
    )
    expect(metric[0]!.exercises[0]!.sets[0]!.loadKg).toBe(100)
    expect(metric[0]!.assumptions.join(' ')).toMatch(/read as kg/)
    const mixed = toDrafts(
      {
        sessionDurationMin: null,
        segments: [seg({ exercises: [lift('kg'), lift(null)] })],
        note: null,
      },
      'imperial',
    )
    expect(mixed[0]!.exercises[1]!.sets[0]!.loadKg).toBe(100)
  })

  it('gives the rest of a session total to the activity without its own time', () => {
    const drafts = toDrafts({
      sessionDurationMin: 60,
      segments: [push, seg({ activity: 'walking', label: 'Treadmill', durationMin: 10 })].map(
        (x, i) => (i === 0 ? { ...x, durationMin: null } : x),
      ),
      note: null,
    })
    expect(drafts.map((d) => d.durationMin)).toEqual([50, 10])
    expect(drafts[0]).toMatchObject({ durationStated: true })
    expect(drafts[0]!.durationNote).toMatch(/60 min session/)
  })

  it('undoes a session total copied into one activity', () => {
    const drafts = toDrafts({
      sessionDurationMin: 60,
      segments: [
        { ...push, durationMin: 60 },
        seg({ activity: 'walking', label: 'Treadmill', durationMin: 10 }),
      ],
      note: null,
    })
    expect(drafts.map((d) => d.durationMin)).toEqual([50, 10])
  })

  it('caps absurd burns instead of failing to save', () => {
    const d = toDraft(seg({ activity: 'stair_climber', durationMin: 1440 }))
    const w = toWorkoutRecord(d, { id: 'x', timestamp: 1, rawText: 'typo', weightKg: 200 })
    expect(w.kcalHigh).toBe(30000)
    expect(w.assumptions.join(' ')).toMatch(/capped/)
    // lifting estimates never exceed a day
    const many = toDraft(
      seg({
        exercises: Array.from({ length: 12 }, () => ({
          name: 'x',
          muscleGroups: [],
          setGroups: [
            { sets: 50, reps: 1, load: null, loadUnit: null, bodyweight: false, durationSec: null },
          ],
        })),
      }),
    )
    expect(many.durationMin).toBe(1440)
  })

  it('stores how the duration was derived on the record', () => {
    const w = toWorkoutRecord(toDraft({ ...push, durationMin: null }), {
      id: 'x',
      timestamp: 1,
      rawText: 'push',
      weightKg: 80,
    })
    expect(w.assumptions.join(' ')).toMatch(/7 sets/)
  })
})
