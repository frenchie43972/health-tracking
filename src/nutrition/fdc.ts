import { z } from 'zod'
import { atwaterKcal, type Per100g } from '../calc/nutrition'
import { db, type HealthDB } from '../db/db'

/**
 * USDA FoodData Central client (https://fdc.nal.usda.gov/api-guide).
 *
 * - The key goes in the `api_key` query param: the documented method, and the only one that
 *   passes CORS from a browser (the X-Api-Key header fails the preflight).
 * - Searches only Foundation, SR Legacy and Survey (FNDDS), whose nutrient values are per 100 g.
 *   Branded foods are skipped for now (their units vary).
 * - Without a personal key we fall back to DEMO_KEY (heavily rate-limited by USDA).
 */

const BASE = 'https://api.nal.usda.gov/fdc/v1'
export const DEMO_KEY = 'DEMO_KEY'
const DATA_TYPES = 'Foundation,SR Legacy,Survey (FNDDS)'
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * FDC nutrient numbers, in fallback order. Energy: 208 (kcal), else Atwater-specific 958,
 * else general 957. Carbs: 205 (by difference), else 205.2 (by summation, some Foundation
 * foods). Fiber: 291, else 293 (AOAC 2011.25, some Foundation foods).
 */
const N = {
  energy: ['208', '958', '957'],
  protein: ['203'],
  fat: ['204'],
  carbs: ['205', '205.2'],
  fiber: ['291', '293'],
  sodium: ['307'],
} as const

const SearchNutrientSchema = z.object({
  nutrientNumber: z.union([z.string(), z.number()]).transform(String),
  value: z.number().optional(),
  unitName: z.string().optional(),
})

const SearchFoodSchema = z.object({
  fdcId: z.number(),
  description: z.string(),
  dataType: z.string(),
  foodNutrients: z.array(SearchNutrientSchema).default([]),
  foodMeasures: z
    .array(
      z.object({
        disseminationText: z.string().optional(),
        gramWeight: z.number().optional(),
      }),
    )
    .default([]),
})

const SearchResponseSchema = z.object({ foods: z.array(SearchFoodSchema).default([]) })

export interface FdcCandidate {
  fdcId: number
  description: string
  dataType: string
  per100g: Per100g
  /** Household portions, e.g. "1 egg = 55 g" (Survey foods mostly). */
  portions: { label: string; grams: number }[]
  /** True when energy was computed from macros because FDC listed none. */
  kcalComputed: boolean
  /** Core nutrients FDC listed no value for (stored as 0). Empty when complete. */
  missing: ('protein' | 'fat' | 'carbs')[]
}

export function toCandidate(food: z.infer<typeof SearchFoodSchema>): FdcCandidate {
  const byNum = new Map<string, number>()
  for (const n of food.foodNutrients) {
    if (n.value !== undefined && !byNum.has(n.nutrientNumber)) byNum.set(n.nutrientNumber, n.value)
  }
  const first = (nums: readonly string[]) =>
    nums.map((num) => byNum.get(num)).find((v) => v !== undefined)
  const protein = first(N.protein)
  const carbs = first(N.carbs)
  const fat = first(N.fat)
  const proteinG = protein ?? 0
  const carbsG = carbs ?? 0
  const fatG = fat ?? 0
  const energy = first(N.energy)
  const missing: FdcCandidate['missing'] = []
  if (protein === undefined) missing.push('protein')
  if (fat === undefined) missing.push('fat')
  if (carbs === undefined) missing.push('carbs')
  return {
    fdcId: food.fdcId,
    description: food.description,
    dataType: food.dataType,
    per100g: {
      kcal: energy ?? atwaterKcal({ proteinG, carbsG, fatG }),
      proteinG,
      carbsG,
      fatG,
      fiberG: first(N.fiber) ?? 0,
      sodiumMg: first(N.sodium) ?? 0,
    },
    portions: food.foodMeasures
      .filter((m) => m.disseminationText && m.gramWeight && m.gramWeight > 0)
      .slice(0, 4)
      .map((m) => ({ label: m.disseminationText!, grams: m.gramWeight! })),
    kcalComputed: energy === undefined,
    missing,
  }
}

export class FdcError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

export interface FdcSearchOptions {
  apiKey?: string
  pageSize?: number
  signal?: AbortSignal
  database?: HealthDB
  fetchImpl?: typeof fetch
  now?: number
  /** Delays before each retry of a transient USDA error (default 400 ms, 1200 ms). */
  retryDelaysMs?: number[]
}

/**
 * USDA's search endpoint intermittently answers valid queries with an empty HTTP 400 (seen in
 * the live eval: the same query alternates 200/400). Treat 400 and 5xx as transient and retry.
 * 403 (bad key) and 429 (rate limit) are not retried.
 */
const TRANSIENT = new Set([400, 500, 502, 503, 504])

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

/** Delete cache rows past their TTL (they're a local trace of what was eaten). */
export async function purgeExpiredFdcCache(database: HealthDB = db, now = Date.now()) {
  return database.fdcCache
    .where('fetchedAt')
    .below(now - CACHE_TTL_MS)
    .delete()
}

/** Generic query sent to USDA: at most 6 words / 60 chars, so free text can't leak through. */
export function normalizeQuery(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .split(' ')
    .slice(0, 6)
    .join(' ')
    .slice(0, 60)
    .trim()
}

/** Search FDC, cached in IndexedDB for 30 days per normalized query. */
export async function searchFoods(
  query: string,
  opts: FdcSearchOptions = {},
): Promise<FdcCandidate[]> {
  const database = opts.database ?? db
  const pageSize = opts.pageSize ?? 6
  const now = opts.now ?? Date.now()
  const normalized = normalizeQuery(query)
  if (!normalized) return []
  const key = `search:v2:${pageSize}:${normalized}`

  const cached = await database.fdcCache.get(key)
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    const parsed = z.array(z.custom<FdcCandidate>()).safeParse(cached.data)
    if (parsed.success) return parsed.data
  }

  const params = new URLSearchParams({
    api_key: opts.apiKey || DEMO_KEY,
    query: normalized,
    dataType: DATA_TYPES,
    pageSize: String(pageSize),
  })
  const url = `${BASE}/foods/search?${params}`
  const doFetch = opts.fetchImpl ?? fetch
  const delays = opts.retryDelaysMs ?? [400, 1200]
  let res = await doFetch(url, { signal: opts.signal })
  for (const ms of delays) {
    if (res.ok || !TRANSIENT.has(res.status)) break
    await sleep(ms, opts.signal)
    res = await doFetch(url, { signal: opts.signal })
  }
  if (!res.ok) {
    if (res.status === 429)
      throw new FdcError(
        opts.apiKey
          ? 'USDA rate limit reached. Try again later.'
          : 'USDA demo-key limit reached. Add your free FDC key in Settings.',
        429,
      )
    if (res.status === 403) throw new FdcError('USDA rejected the FDC API key.', 403)
    throw new FdcError(`USDA FoodData Central error (${res.status}) after retries.`, res.status)
  }
  const body = SearchResponseSchema.parse(await res.json())
  const candidates = body.foods.map(toCandidate)
  await database.fdcCache.put({ key, data: candidates, fetchedAt: now })
  return candidates
}
