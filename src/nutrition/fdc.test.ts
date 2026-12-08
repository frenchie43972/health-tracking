import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthDB } from '../db/db'
import { FdcError, searchFoods, toCandidate } from './fdc'

// Shapes copied from real FDC search responses (values are public USDA data).
const fdcResponse = {
  foods: [
    {
      fdcId: 2646170,
      description: 'Chicken, breast, boneless, skinless, raw',
      dataType: 'Foundation',
      foodNutrients: [
        { nutrientNumber: '203', value: 22.5, unitName: 'G' },
        { nutrientNumber: '204', value: 1.93, unitName: 'G' },
        { nutrientNumber: '205', value: 0, unitName: 'G' },
        { nutrientNumber: '957', value: 106, unitName: 'KCAL' },
        { nutrientNumber: '958', value: 112, unitName: 'KCAL' },
        { nutrientNumber: '307', value: 65.8, unitName: 'MG' },
      ],
    },
    {
      fdcId: 2707159,
      description: 'Egg, whole, fried with butter',
      dataType: 'Survey (FNDDS)',
      foodNutrients: [
        { nutrientNumber: '208', value: 182, unitName: 'KCAL' },
        { nutrientNumber: '203', value: 11.61, unitName: 'G' },
        { nutrientNumber: '204', value: 14.64, unitName: 'G' },
        { nutrientNumber: '205', value: 0.9, unitName: 'G' },
      ],
      foodMeasures: [
        { disseminationText: '1 egg', gramWeight: 55 },
        { disseminationText: '1 cup', gramWeight: 135 },
      ],
    },
  ],
}

let db: HealthDB
let n = 0
beforeEach(() => {
  db = new HealthDB(`fdc-${n++}`)
})
afterEach(async () => {
  await db.delete()
})

const okFetch = () =>
  vi.fn().mockImplementation(async () => new Response(JSON.stringify(fdcResponse), { status: 200 }))

describe('toCandidate', () => {
  it('prefers 208 energy, then 958 (Atwater specific), and fills missing nutrients with 0', () => {
    const [chicken, egg] = fdcResponse.foods.map((f) =>
      toCandidate({ foodMeasures: [], ...f } as never),
    )
    expect(chicken!.per100g).toMatchObject({ kcal: 112, proteinG: 22.5, fiberG: 0, sodiumMg: 65.8 })
    expect(egg!.per100g.kcal).toBe(182)
    expect(egg!.portions).toEqual([
      { label: '1 egg', grams: 55 },
      { label: '1 cup', grams: 135 },
    ])
  })

  it('computes energy from macros when FDC lists none', () => {
    const c = toCandidate({
      fdcId: 1,
      description: 'x',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrientNumber: '203', value: 10 },
        { nutrientNumber: '204', value: 10 },
      ],
      foodMeasures: [],
    })
    expect(c.per100g.kcal).toBe(130)
    expect(c.kcalComputed).toBe(true)
    expect(c.missing).toEqual(['carbs'])
  })

  it('falls back to carbs by summation (205.2) and AOAC fiber (293)', () => {
    const c = toCandidate({
      fdcId: 2,
      description: 'y',
      dataType: 'Foundation',
      foodNutrients: [
        { nutrientNumber: '958', value: 90 },
        { nutrientNumber: '203', value: 1 },
        { nutrientNumber: '204', value: 0.3 },
        { nutrientNumber: '205.2', value: 20 },
        { nutrientNumber: '293', value: 2.5 },
      ],
      foodMeasures: [],
    })
    expect(c.per100g).toMatchObject({ kcal: 90, carbsG: 20, fiberG: 2.5 })
    expect(c.missing).toEqual([])
  })
})

describe('searchFoods', () => {
  it('sends the key as api_key, restricts data types, and caches results', async () => {
    const fetchImpl = okFetch()
    const r1 = await searchFoods('  Egg  Fried ', { apiKey: 'k', database: db, fetchImpl })
    expect(r1).toHaveLength(2)
    const url = new URL(fetchImpl.mock.calls[0]![0] as string)
    expect(url.searchParams.get('api_key')).toBe('k')
    expect(url.searchParams.get('query')).toBe('egg fried')
    expect(url.searchParams.get('dataType')).toBe('Foundation,SR Legacy,Survey (FNDDS)')

    const r2 = await searchFoods('egg fried', { apiKey: 'k', database: db, fetchImpl })
    expect(r2).toEqual(r1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('refetches after the cache expires', async () => {
    const fetchImpl = okFetch()
    await searchFoods('egg', { database: db, fetchImpl, now: 0 })
    await searchFoods('egg', { database: db, fetchImpl, now: 31 * 24 * 3600 * 1000 })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('caps queries at 6 words / 60 chars and purges expired cache rows', async () => {
    const { normalizeQuery, purgeExpiredFdcCache } = await import('./fdc')
    expect(normalizeQuery(' A  b c d e f g h ')).toBe('a b c d e f')
    expect(normalizeQuery('x'.repeat(100))).toHaveLength(60)
    await db.fdcCache.bulkPut([
      { key: 'old', data: [], fetchedAt: 0 },
      { key: 'new', data: [], fetchedAt: 40 * 24 * 3600 * 1000 },
    ])
    await purgeExpiredFdcCache(db, 41 * 24 * 3600 * 1000)
    expect((await db.fdcCache.toArray()).map((r) => r.key)).toEqual(['new'])
  })

  it('falls back to DEMO_KEY and explains rate limits', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 429 }))
    const err = await searchFoods('egg', { database: db, fetchImpl }).catch((e) => e)
    expect(new URL(fetchImpl.mock.calls[0]![0] as string).searchParams.get('api_key')).toBe(
      'DEMO_KEY',
    )
    expect(err).toBeInstanceOf(FdcError)
    expect(err.message).toMatch(/Add your free FDC key/)
  })

  it('retries transient USDA errors (empty 400s, 5xx) but not 403/429', async () => {
    const flaky = vi
      .fn()
      .mockImplementationOnce(async () => new Response('', { status: 400 }))
      .mockImplementationOnce(async () => new Response('', { status: 503 }))
      .mockImplementation(async () => new Response(JSON.stringify(fdcResponse), { status: 200 }))
    const r = await searchFoods('egg', { database: db, fetchImpl: flaky, retryDelaysMs: [0, 0] })
    expect(r).toHaveLength(2)
    expect(flaky).toHaveBeenCalledTimes(3)

    const always400 = vi.fn().mockImplementation(async () => new Response('', { status: 400 }))
    const err = await searchFoods('rice', {
      database: db,
      fetchImpl: always400,
      retryDelaysMs: [0, 0],
    }).catch((e) => e)
    expect(err).toBeInstanceOf(FdcError)
    expect(always400).toHaveBeenCalledTimes(3)

    const limited = vi.fn().mockImplementation(async () => new Response('', { status: 429 }))
    await searchFoods('oat', { database: db, fetchImpl: limited, retryDelaysMs: [0, 0] }).catch(
      () => {},
    )
    expect(limited).toHaveBeenCalledTimes(1)
  })
})
