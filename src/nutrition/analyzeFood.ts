import Anthropic from '@anthropic-ai/sdk'
import { scalePer100g } from '../calc/nutrition'
import { massUnitToGrams } from '../calc/units'
import { parseWith, type AiDeps } from '../ai/parse'
import {
  FOOD_MATCH_SYSTEM,
  FOOD_PHOTO_PROMPT_VERSION,
  FOOD_PHOTO_SPLIT_SYSTEM,
  FOOD_PROMPT_VERSION,
  FOOD_SPLIT_SYSTEM,
  FoodMatchSchema,
  FoodSplitSchema,
  foodMatchUser,
  foodPhotoUser,
  foodSplitUser,
  type FoodMatch,
  type FoodSplit,
  type MatchInputItem,
} from '../ai/prompts/food'
import { FoodItemSchema, type FoodItem } from '../schemas/records'
import { FdcError, searchFoods, type FdcCandidate, type FdcSearchOptions } from './fdc'

export interface AnalyzeFoodOptions {
  ai: AiDeps
  /** Personal FDC key; undefined uses USDA's DEMO_KEY. */
  fdcKey?: string
  /** Set false to skip USDA and use model estimates only. */
  useUsda?: boolean
  signal?: AbortSignal
  fdc?: Pick<FdcSearchOptions, 'database' | 'fetchImpl'>
}

export interface AnalyzeFoodResult {
  items: FoodItem[]
  note: string | null
  modelId: string
  promptVersion: string
  /** Non-fatal: some or all USDA lookups/matching failed and estimates were used instead. */
  usdaWarning?: string
}

type SplitItem = FoodSplit['items'][number]

/** A meal photo (already downscaled and JPEG-encoded) plus an optional caption. */
export interface FoodPhoto {
  image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }
  caption: string
}

/** Portions read off a photo are guesses: never rate them "high", and say where they came from. */
const PHOTO_NOTE = 'Portion estimated from the photo'

/**
 * text → items (Claude) → USDA candidates (FDC search) → best match (Claude) → nutrients (code).
 * Items without a good USDA match keep the model's estimate, flagged source "llm-estimate".
 */
export async function analyzeFood(
  input: string | FoodPhoto,
  opts: AnalyzeFoodOptions,
): Promise<AnalyzeFoodResult> {
  const photo = typeof input !== 'string'
  const split = await parseWith(opts.ai, {
    system: photo ? FOOD_PHOTO_SPLIT_SYSTEM : FOOD_SPLIT_SYSTEM,
    user: photo ? foodPhotoUser(input.image, input.caption) : foodSplitUser(input),
    schema: FoodSplitSchema,
    signal: opts.signal,
  })
  const base = {
    note: split.data.note,
    modelId: split.model,
    promptVersion: photo ? FOOD_PHOTO_PROMPT_VERSION : FOOD_PROMPT_VERSION,
  }
  const result = await finishAnalysis(split.data.items, base, opts)
  if (!photo) return result
  return {
    ...result,
    items: result.items.map((i) => ({
      ...i,
      confidence: i.confidence === 'high' ? 'medium' : i.confidence,
      assumptions: i.assumptions.includes(PHOTO_NOTE)
        ? i.assumptions
        : [PHOTO_NOTE, ...i.assumptions],
    })),
  }
}

async function finishAnalysis(
  splitItems: SplitItem[],
  base: Pick<AnalyzeFoodResult, 'note' | 'modelId' | 'promptVersion'>,
  opts: AnalyzeFoodOptions,
): Promise<AnalyzeFoodResult> {
  if (splitItems.length === 0) return { ...base, items: [] }

  // Weight-based amounts: grams computed in code, not trusted to the model.
  const gramsInCode = splitItems.map((i) => massUnitToGrams(i.quantity, i.unit))
  const estimates = () => splitItems.map((item, i) => fromEstimate(item, gramsInCode[i]))
  if (opts.useUsda === false) return { ...base, items: estimates() }

  // USDA lookups in parallel, settled per item: one failed search only costs that item.
  const settled = await Promise.allSettled(
    splitItems.map((i) =>
      searchFoods(i.fdcQuery, { apiKey: opts.fdcKey, signal: opts.signal, ...opts.fdc }),
    ),
  )
  if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException('Aborted', 'AbortError')
  const candidates: FdcCandidate[][] = settled.map((r) => (r.status === 'fulfilled' ? r.value : []))
  const failures = settled.filter((r) => r.status === 'rejected')
  let usdaWarning: string | undefined
  if (failures.length > 0) {
    const e = failures[0]!.reason
    const why = e instanceof FdcError ? e.message : 'USDA lookup failed.'
    usdaWarning =
      failures.length === settled.length
        ? `${why} Showing AI estimates instead.`
        : `${why} Some items use AI estimates instead.`
  }
  const withWarning = <T extends object>(r: T) => (usdaWarning ? { ...r, usdaWarning } : r)

  const fatListedSeparately = splitItems.some((i) => i.isAddedFat)

  const matchInput: MatchInputItem[] = splitItems
    .map((item, index) => ({
      index,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      grams: Math.round(gramsInCode[index] ?? item.grams),
      assumptions: item.assumptions,
      candidates: candidates[index]!.map((c) => ({
        fdcId: c.fdcId,
        description: c.description,
        dataType: c.dataType,
        kcalPer100g: Math.round(c.per100g.kcal),
        proteinPer100g: c.per100g.proteinG,
        fatPer100g: c.per100g.fatG,
        carbsPer100g: c.per100g.carbsG,
        portions: c.portions.map((p) => `${p.label} = ${p.grams} g`),
      })),
    }))
    .filter((m) => m.candidates.length > 0)

  if (matchInput.length === 0) return withWarning({ ...base, items: estimates() })

  let matches: FoodMatch['matches']
  try {
    const match = await parseWith(opts.ai, {
      system: FOOD_MATCH_SYSTEM,
      user: foodMatchUser(matchInput, fatListedSeparately),
      schema: FoodMatchSchema,
      signal: opts.signal,
    })
    matches = match.data.matches
  } catch (e) {
    // Matching is an enhancement: if it fails, keep the parse and fall back to estimates.
    // Auth/key problems and aborts still surface, since every later call would fail too.
    if (opts.signal?.aborted || e instanceof Anthropic.AuthenticationError) throw e
    return {
      ...base,
      items: estimates(),
      usdaWarning: 'USDA matching failed. Showing AI estimates instead.',
    }
  }

  const items = splitItems.map((item, index) => {
    const m = matches.find((x) => x.item === index)
    // Only accept an fdcId that was actually offered for this item.
    const chosen =
      m?.fdcId != null ? candidates[index]!.find((c) => c.fdcId === m.fdcId) : undefined
    if (!m || !chosen) return fromEstimate(item, gramsInCode[index])
    if (m.confidence === 'low')
      return fromEstimate(item, gramsInCode[index], [
        `Closest USDA entry was only a rough match ("${chosen.description}"); using an AI estimate`,
      ])
    return fromUsda(item, chosen, finalGrams(item, gramsInCode[index], m.grams), m.confidence)
  })

  return withWarning({ ...base, items })
}

/**
 * Grams for a USDA-matched item. Weights given in g/oz/lb/kg are converted in code and the
 * model's number is ignored. For counts/household measures the match model may pick a USDA
 * portion, but only within 0.25–4× of the split estimate (guards against unit mix-ups).
 */
export function finalGrams(item: SplitItem, codeGrams: number | undefined, matchGrams: number) {
  if (codeGrams !== undefined) return codeGrams
  const base = item.grams
  if (!(matchGrams > 0) || !(base > 0)) return base > 0 ? base : Math.max(0, matchGrams)
  const ratio = matchGrams / base
  return ratio >= 0.25 && ratio <= 4 ? matchGrams : base
}

const clamp = (x: number, max: number) => (Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : 0)

/** Bring model numbers into FoodItemSchema bounds so one odd value can't fail the whole entry. */
function sanitizeBasics(item: SplitItem, grams: number) {
  return {
    name: item.name.trim() || 'Food item',
    quantity: clamp(item.quantity, 100000),
    unit: item.unit.trim() || 'serving',
    grams: Math.round(clamp(grams, 5000)),
  }
}

function fromEstimate(item: SplitItem, codeGrams?: number, extra: string[] = []): FoodItem {
  const basics = sanitizeBasics(item, item.grams)
  let n = item.estimate
  const assumptions = [...item.assumptions, ...extra]
  // If the amount was a weight, trust code's grams and rescale the estimate to match.
  if (codeGrams !== undefined && item.grams > 0 && Math.abs(codeGrams - item.grams) >= 1) {
    const f = codeGrams / item.grams
    n = {
      kcal: n.kcal * f,
      proteinG: n.proteinG * f,
      carbsG: n.carbsG * f,
      fatG: n.fatG * f,
      fiberG: n.fiberG * f,
      sodiumMg: n.sodiumMg * f,
    }
    basics.grams = Math.round(clamp(codeGrams, 5000))
  }
  return FoodItemSchema.parse({
    ...basics,
    ...roundNutrients(n),
    source: 'llm-estimate',
    confidence: 'low',
    assumptions,
  })
}

function fromUsda(
  item: SplitItem,
  c: FdcCandidate,
  grams: number,
  confidence: FoodItem['confidence'],
): FoodItem {
  const basics = sanitizeBasics(item, grams)
  const assumptions = [...item.assumptions]
  if (Math.abs(basics.grams - item.grams) >= 1) assumptions.push(`Portion set to ${basics.grams} g`)
  if (c.kcalComputed) assumptions.push('Calories computed from macros (USDA lists none)')
  if (c.missing.length > 0) {
    assumptions.push(`USDA lists no ${c.missing.join('/')} for this entry; counted as 0`)
    if (confidence === 'high') confidence = 'medium'
  }
  return FoodItemSchema.parse({
    ...basics,
    ...scalePer100g(c.per100g, basics.grams),
    source: 'usda',
    fdcId: c.fdcId,
    fdcDescription: c.description,
    confidence,
    assumptions,
  })
}

function roundNutrients(n: SplitItem['estimate']) {
  const r1 = (x: number, max: number) => Math.round(clamp(x, max) * 10) / 10
  return {
    kcal: Math.round(clamp(n.kcal, 10000)),
    proteinG: r1(n.proteinG, 1000),
    carbsG: r1(n.carbsG, 1000),
    fatG: r1(n.fatG, 1000),
    fiberG: r1(n.fiberG, 500),
    sodiumMg: Math.round(clamp(n.sodiumMg, 50000)),
  }
}
