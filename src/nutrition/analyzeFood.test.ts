import type Anthropic from '@anthropic-ai/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthDB } from '../db/db'
import { analyzeFood } from './analyzeFood'
import type { FoodMatch, FoodSplit } from '../ai/prompts/food'

// Synthetic example: "6 oz grilled chicken breast with two medium eggs over easy and a mystery sauce"
const split: FoodSplit = {
  items: [
    {
      name: 'chicken breast, skinless, grilled',
      quantity: 6,
      unit: 'oz',
      grams: 150,
      isAddedFat: false,
      fdcQuery: 'chicken breast skinless roasted',
      assumptions: ['Cooked weight'],
      estimate: { kcal: 280, proteinG: 53, carbsG: 0, fatG: 6, fiberG: 0, sodiumMg: 125 },
    },
    {
      name: 'egg, whole, fried',
      quantity: 2,
      unit: 'medium',
      grams: 88,
      isAddedFat: false,
      fdcQuery: 'egg whole fried',
      assumptions: ['Fried in butter'],
      estimate: { kcal: 180, proteinG: 12, carbsG: 1, fatG: 14, fiberG: 0, sodiumMg: 190 },
    },
    {
      name: 'house sauce',
      quantity: 1,
      unit: 'tbsp',
      grams: 15,
      isAddedFat: false,
      fdcQuery: 'sauce house special',
      assumptions: [],
      estimate: { kcal: 40.4, proteinG: 0.04, carbsG: 2, fatG: 3.5, fiberG: 0, sodiumMg: 150.6 },
    },
  ],
  note: null,
}

const fdcByQuery: Record<string, object[]> = {
  'chicken breast skinless roasted': [
    {
      fdcId: 171077,
      description: 'Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrientNumber: '208', value: 120 },
        { nutrientNumber: '203', value: 22.5 },
        { nutrientNumber: '204', value: 2.6 },
        { nutrientNumber: '205', value: 0 },
      ],
    },
    {
      fdcId: 171477,
      description: 'Chicken, broilers or fryers, breast, meat only, cooked, roasted',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrientNumber: '208', value: 166 },
        { nutrientNumber: '203', value: 31.0 },
        { nutrientNumber: '205', value: 0 },
        { nutrientNumber: '204', value: 3.57 },
        { nutrientNumber: '307', value: 74 },
      ],
    },
  ],
  'egg whole fried': [
    {
      fdcId: 2707159,
      description: 'Egg, whole, fried with butter',
      dataType: 'Survey (FNDDS)',
      foodNutrients: [
        { nutrientNumber: '208', value: 182 },
        { nutrientNumber: '203', value: 11.61 },
        { nutrientNumber: '204', value: 14.64 },
        { nutrientNumber: '205', value: 0.9 },
      ],
      foodMeasures: [{ disseminationText: '1 egg', gramWeight: 46 }],
    },
  ],
  'sauce house special': [],
}

const match: FoodMatch = {
  matches: [
    { item: 0, fdcId: 171477, grams: 300, confidence: 'high', reason: 'cooked, roasted ≈ grilled' },
    { item: 1, fdcId: 2707159, grams: 92, confidence: 'high', reason: 'fried in butter' },
  ],
}

function fakeAi(responses: object[]) {
  const parse = vi.fn()
  for (const r of responses)
    parse.mockResolvedValueOnce({
      model: 'claude-sonnet-5-5',
      stop_reason: 'end_turn',
      usage: {},
      parsed_output: r,
    })
  return {
    parse,
    ai: {
      client: { messages: { parse } } as unknown as Anthropic,
      route: { model: 'claude-sonnet-5-5' as const, effort: 'low' as const },
    },
  }
}

const fetchImpl = vi.fn(async (url: string | URL | Request) => {
  const q = new URL(String(url)).searchParams.get('query')!
  return new Response(JSON.stringify({ foods: fdcByQuery[q] ?? [] }), { status: 200 })
})

let database: HealthDB
let n = 0
beforeEach(() => {
  database = new HealthDB(`analyze-${n++}`)
  fetchImpl.mockClear()
})
afterEach(async () => {
  await database.delete()
})

describe('analyzeFood', () => {
  it('uses USDA values scaled by code for matched items and estimates for the rest', async () => {
    const { ai, parse } = fakeAi([split, match])
    const r = await analyzeFood('…', { ai, fdcKey: 'k', fdc: { database, fetchImpl } })

    expect(r.modelId).toBe('claude-sonnet-5-5')
    expect(r.promptVersion).toBe('food-v2')
    expect(r.usdaWarning).toBeUndefined()
    const [chicken, eggs, sauce] = r.items

    // 6 oz → 170 g in code (the split's 150 g and the match's 300 g are both ignored);
    // 170 g × 166 kcal/100 g = 282.2 → 282 (code math, not the model's 280)
    expect(chicken).toMatchObject({ source: 'usda', fdcId: 171477, grams: 170, kcal: 282 })
    expect(chicken!.proteinG).toBe(52.7)
    expect(chicken!.fdcDescription).toMatch(/roasted/)

    // a count: grams refined from household measures (2 × 46 g = 92 g) and noted;
    expect(eggs).toMatchObject({ source: 'usda', grams: 92, kcal: 167, confidence: 'high' })
    expect(eggs!.assumptions.join(' ')).toMatch(/Portion set to 92 g/)

    // no candidates → estimate, low confidence, rounded
    expect(sauce).toMatchObject({
      source: 'llm-estimate',
      confidence: 'low',
      kcal: 40,
      sodiumMg: 151,
    })

    // the match prompt only includes items that had candidates
    const matchUser = parse.mock.calls[1]![0].messages[0].content as string
    expect(matchUser).toContain('171477')
    expect(matchUser).toContain('"fatListedSeparately":false')
    expect(matchUser).toContain('"fatPer100g": 3.57')
    expect(matchUser).toContain('"grams": 170')
    expect(matchUser).not.toContain('house sauce')
  })

  it('ignores an fdcId the model invented', async () => {
    const bad: FoodMatch = {
      matches: [{ item: 0, fdcId: 999, grams: 170, confidence: 'high', reason: '' }],
    }
    const { ai } = fakeAi([{ ...split, items: [split.items[0]!] }, bad])
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl } })
    expect(r.items[0]!.source).toBe('llm-estimate')
  })

  it('rejects an fdcId offered for a different item', async () => {
    const swapped: FoodMatch = {
      matches: [
        { item: 0, fdcId: 2707159, grams: 170, confidence: 'high', reason: '' },
        { item: 1, fdcId: 2707159, grams: 92, confidence: 'high', reason: '' },
      ],
    }
    const { ai } = fakeAi([{ ...split, items: split.items.slice(0, 2) }, swapped])
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl } })
    expect(r.items.map((i) => i.source)).toEqual(['llm-estimate', 'usda'])
  })

  it('uses the estimate for low-confidence matches, and code grams for weights', async () => {
    const low: FoodMatch = {
      matches: [{ item: 0, fdcId: 171077, grams: 170, confidence: 'low', reason: 'raw' }],
    }
    const { ai } = fakeAi([{ ...split, items: [split.items[0]!] }, low])
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl } })
    // estimate (280 kcal for the model's 150 g) rescaled to code's 170 g: 280 × 170.1/150 ≈ 318
    expect(r.items[0]).toMatchObject({ source: 'llm-estimate', grams: 170, kcal: 318 })
    expect(r.items[0]!.assumptions.join(' ')).toMatch(/rough match/)
  })

  it('tells the matcher when cooking fat is its own item', async () => {
    const butter = {
      ...split.items[2]!,
      name: 'butter',
      fdcQuery: 'egg whole fried',
      isAddedFat: true,
    }
    const { ai, parse } = fakeAi([{ ...split, items: [split.items[1]!, butter] }, { matches: [] }])
    await analyzeFood('…', { ai, fdc: { database, fetchImpl } })
    const matchUser = parse.mock.calls[1]![0].messages[0].content as string
    expect(matchUser).toContain('"fatListedSeparately":true')
  })

  it('keeps household-measure grams when the matcher strays more than 4×', async () => {
    const { finalGrams } = await import('./analyzeFood')
    const eggs = split.items[1]!
    expect(finalGrams(eggs, undefined, 92)).toBe(92)
    expect(finalGrams(eggs, undefined, 500)).toBe(88)
    expect(finalGrams(eggs, undefined, 10)).toBe(88)
    expect(finalGrams(eggs, undefined, 0)).toBe(88)
    expect(finalGrams(eggs, 170, 92)).toBe(170)
  })

  it('clamps out-of-range model numbers instead of failing the entry', async () => {
    const wild = {
      ...split.items[2]!,
      unit: ' ',
      grams: 9000,
      estimate: { kcal: 20000, proteinG: -3, carbsG: NaN, fatG: 2000, fiberG: 1, sodiumMg: 1 },
    }
    const { ai } = fakeAi([{ items: [wild], note: null }])
    const r = await analyzeFood('…', { ai, useUsda: false })
    expect(r.items[0]).toMatchObject({
      unit: 'serving',
      grams: 5000,
      kcal: 10000,
      proteinG: 0,
      carbsG: 0,
      fatG: 1000,
    })
  })

  it('falls back to estimates with a warning when the match call fails', async () => {
    const { ai, parse } = fakeAi([split])
    parse.mockRejectedValueOnce(new Error('boom'))
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl } })
    expect(r.items.every((i) => i.source === 'llm-estimate')).toBe(true)
    expect(r.items[0]!.grams).toBe(170)
    expect(r.usdaWarning).toMatch(/matching failed/)
  })

  it('uses USDA for the items whose lookup worked when another fails', async () => {
    const { ai } = fakeAi([{ ...split, items: split.items.slice(0, 2) }, match])
    const partial = vi.fn(async (url: string | URL | Request) => {
      const q = new URL(String(url)).searchParams.get('query')!
      if (q === 'egg whole fried') return new Response('{}', { status: 403 })
      return new Response(JSON.stringify({ foods: fdcByQuery[q] ?? [] }), { status: 200 })
    })
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl: partial } })
    expect(r.items.map((i) => i.source)).toEqual(['usda', 'llm-estimate'])
    expect(r.usdaWarning).toMatch(/Some items/)
  })

  it('notes nutrients USDA does not list and caps confidence at medium', async () => {
    const sparse = {
      'egg whole fried': [
        {
          fdcId: 5,
          description: 'Egg, whole, cooked',
          dataType: 'SR Legacy',
          foodNutrients: [{ nutrientNumber: '208', value: 150 }],
        },
      ],
    } as Record<string, object[]>
    const f = vi.fn(async (url: string | URL | Request) => {
      const q = new URL(String(url)).searchParams.get('query')!
      return new Response(JSON.stringify({ foods: sparse[q] ?? [] }), { status: 200 })
    })
    const { ai } = fakeAi([
      { ...split, items: [split.items[1]!] },
      { matches: [{ item: 0, fdcId: 5, grams: 88, confidence: 'high', reason: '' }] },
    ])
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl: f } })
    expect(r.items[0]).toMatchObject({ source: 'usda', confidence: 'medium', kcal: 132 })
    expect(r.items[0]!.assumptions.join(' ')).toMatch(/no protein\/fat\/carbs/)
  })

  it('falls back to estimates with a warning when USDA fails', async () => {
    const { ai, parse } = fakeAi([split])
    const failing = vi.fn(async () => new Response('{}', { status: 429 }))
    const r = await analyzeFood('…', { ai, fdc: { database, fetchImpl: failing } })
    expect(r.items.every((i) => i.source === 'llm-estimate')).toBe(true)
    expect(r.usdaWarning).toMatch(/demo-key limit.*AI estimates instead/)
    expect(parse).toHaveBeenCalledTimes(1)
  })

  it('skips USDA entirely when disabled, and handles non-food input', async () => {
    const { ai } = fakeAi([split, { items: [], note: 'That is not food.' }])
    const r1 = await analyzeFood('…', { ai, useUsda: false, fdc: { database, fetchImpl } })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(r1.items).toHaveLength(3)
    const r2 = await analyzeFood('my car', { ai, fdc: { database, fetchImpl } })
    expect(r2).toMatchObject({ items: [], note: 'That is not food.' })
  })

  it('reads a photo with the photo prompt, sends the image first, and caps confidence', async () => {
    const { ai, parse } = fakeAi([split, match])
    const r = await analyzeFood(
      { image: { mediaType: 'image/jpeg', base64: 'AAAA' }, caption: 'cooked in no oil' },
      { ai, fdcKey: 'k', fdc: { database, fetchImpl } },
    )
    expect(r.promptVersion).toBe('food-photo-v1+food-v2')
    const req = parse.mock.calls[0]![0]
    expect(req.system).toContain('Photos:')
    const [img, text] = req.messages[0].content
    expect(img).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' },
    })
    expect(text.text).toContain('cooked in no oil')
    // Same USDA math as text entries, but no portion read off a photo is "high" confidence.
    expect(r.items[0]).toMatchObject({ source: 'usda', fdcId: 171477, confidence: 'medium' })
    expect(r.items.every((i) => i.confidence !== 'high')).toBe(true)
    expect(r.items.every((i) => i.assumptions[0] === 'Portion estimated from the photo')).toBe(true)
  })
})
