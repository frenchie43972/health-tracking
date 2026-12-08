import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import fixtures from '../../tests/fixtures/insights.json'
import { INSIGHTS_SYSTEM } from '../ai/prompts/insights'
import { addDays } from '../calc/trends'
import { defaultProfile } from '../db/profile'
import type { FoodEntry, UnitSystem, WeighIn, Workout } from '../schemas/records'
import { buildSummaryInput, generateWeeklySummary } from './weeklySummary'

const monday = new Date(2026, 10, 2).getTime()
const at = (day: number, hour = 12) => addDays(monday, Math.floor(day)) + hour * 3600e3

type Case = (typeof fixtures.cases)[number]
function dataFor(c: Case) {
  const food: FoodEntry[] = c.food.map(([d, kcal, p], i) => ({
    id: `f${i}`,
    timestamp: at(d!),
    meal: 'lunch',
    rawText: 'synthetic',
    items: [
      {
        name: 'meal',
        quantity: 1,
        unit: 'serving',
        grams: 300,
        kcal: kcal!,
        proteinG: p!,
        carbsG: 0,
        fatG: 0,
        fiberG: 0,
        sodiumMg: 0,
        source: 'llm-estimate',
        confidence: 'medium',
        assumptions: [],
      },
    ],
  }))
  const workouts: Workout[] = c.workouts.map((d, i) => ({
    id: `w${i}`,
    timestamp: at(d, 18),
    rawText: 'synthetic',
    kind: 'resistance',
    durationMin: 45,
    exercises: [],
    intensity: 'moderate',
    met: 5,
    kcalLow: 200,
    kcalHigh: 300,
    assumptions: [],
  }))
  const weighIns: WeighIn[] = c.weighIns.map(([d, kg], i) => ({
    id: `k${i}`,
    timestamp: at(d!, 7),
    kg: kg!,
    source: 'manual',
  }))
  return { food, workouts, weighIns }
}
const profileFor = (u: string) => ({ ...defaultProfile(), unitSystem: u as UnitSystem })
const nowFor = (c: Case) => addDays(monday, Math.floor(c.nowDay)) + (c.nowDay % 1) * 86400e3

describe('weekly summary input (tests/fixtures/insights.json)', () => {
  it.each(fixtures.cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const input = buildSummaryInput(monday, dataFor(c), profileFor(c.unitSystem), nowFor(c))
    expect(input).toMatchObject(c.expect)
  })

  it('sends aggregates only', () => {
    const c = fixtures.cases[0]!
    const input = buildSummaryInput(monday, dataFor(c), profileFor(c.unitSystem), nowFor(c))
    expect(Object.keys(input).sort()).toEqual(
      ['goals', 'period', 'previousWeek', 'thisWeek', 'units'].sort(),
    )
    expect(JSON.stringify(input)).not.toContain('synthetic')
  })

  it('names only fields that exist in the input', () => {
    const c = fixtures.cases[0]!
    const input = buildSummaryInput(monday, dataFor(c), profileFor(c.unitSystem), nowFor(c))
    const keys = new Set<string>()
    const walk = (o: unknown) => {
      if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) {
          keys.add(k)
          walk(v)
        }
    }
    walk(input)
    // camelCase identifiers and dotted paths in the prompt, e.g. daysLogged, period.inProgress
    const named = INSIGHTS_SYSTEM.match(
      /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b|\b[a-z]+\.[a-z]+[A-Za-z]*\b/g,
    )!
    const fields = named.flatMap((n) => n.split('.'))
    for (const f of new Set(fields)) expect(keys, `prompt names "${f}"`).toContain(f)
    for (const f of ['units', 'goals', 'days', 'volume']) expect(keys).toContain(f)
  })
})

describe('generateWeeklySummary', () => {
  const ai = (parsed: unknown) => {
    const parse = vi.fn().mockResolvedValue({
      model: 'claude-sonnet-5-5',
      stop_reason: 'end_turn',
      usage: {},
      parsed_output: parsed,
    })
    return {
      parse,
      deps: {
        client: { messages: { parse } } as unknown as Anthropic,
        route: { model: 'claude-sonnet-5-5' as const, effort: 'medium' as const },
      },
    }
  }
  const input = buildSummaryInput(
    monday,
    { food: [], workouts: [], weighIns: [] },
    defaultProfile(),
    at(9),
  )

  it('uses the stable system prompt, caps lists and keeps its input', async () => {
    const { parse, deps } = ai({
      headline: ' Solid week. ',
      wins: ['a', 'b', 'c', 'd'],
      watchouts: [' '],
      suggestions: ['x'.repeat(500)],
    })
    const r = await generateWeeklySummary(monday, input, { ai: deps, id: 's1', now: 5 })
    expect(r).toMatchObject({
      id: 's1',
      weekStart: monday,
      createdAt: 5,
      headline: 'Solid week.',
      wins: ['a', 'b', 'c'],
      watchouts: [],
      modelId: 'claude-sonnet-5-5',
      promptVersion: 'insights-v2',
    })
    expect(r.suggestions[0]).toHaveLength(300)
    expect(r.input).toEqual(input)
    const body = parse.mock.calls[0]![0]
    expect(body.system).toBe(INSIGHTS_SYSTEM)
    expect(body.output_config.effort).toBe('medium')
    expect(body.messages[0].content).toContain('"thisWeek"')
  })

  it('rejects an empty headline', async () => {
    const { deps } = ai({ headline: '  ', wins: [], watchouts: [], suggestions: [] })
    await expect(generateWeeklySummary(monday, input, { ai: deps, id: 's2' })).rejects.toThrow(
      /empty/,
    )
  })
})
