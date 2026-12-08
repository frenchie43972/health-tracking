import { AiParseError } from '../ai/client'
import { parseWith, type AiDeps } from '../ai/parse'
import {
  INSIGHTS_PROMPT_VERSION,
  INSIGHTS_SYSTEM,
  WeeklySummarySchema,
  insightsUser,
} from '../ai/prompts/insights'
import { addDays, periodStats, type PeriodStats } from '../calc/trends'
import { kgToLb, round } from '../calc/units'
import {
  WeeklySummaryRecordSchema,
  type FoodEntry,
  type Profile,
  type WeighIn,
  type WeeklySummaryRecord,
  type Workout,
} from '../schemas/records'

/** A week-over-week weight change below this is normal day-to-day fluctuation (water, food). */
/** Longest headline or item kept; the prompt asks for one sentence each. */
const MAX_ITEM = 300

export const WEIGHT_NOISE_KG = 0.5

/** Stats in the person's units, so the model never converts (code computes; the model writes). */
function inUnits(s: PeriodStats, units: Profile['unitSystem']) {
  const { weightPrevAvgKg, weightAvgKg, volumeKg, ...rest } = s
  const w = (kg: number | null) =>
    kg === null ? null : round(units === 'metric' ? kg : kgToLb(kg), 1)
  const changeKg =
    weightPrevAvgKg !== null && weightAvgKg !== null ? weightAvgKg - weightPrevAvgKg : null
  return {
    ...rest,
    fewDaysLogged: s.daysLogged < 4,
    weightAvgPrev7Days: w(weightPrevAvgKg),
    weightAvg: w(weightAvgKg),
    weightChange: changeKg === null ? null : w(changeKg),
    // Decided in kg before conversion, so the threshold doesn't depend on display units.
    weightChangeWithinNoise: changeKg === null ? null : Math.abs(changeKg) < WEIGHT_NOISE_KG,
    volume: Math.round(units === 'metric' ? volumeKg : kgToLb(volumeKg)),
  }
}

/**
 * The model's whole input: aggregates only (no raw text or individual entries). For a week still
 * in progress, both weeks cover the same first N days so totals compare like for like.
 */
export function buildSummaryInput(
  weekStart: number,
  data: { food: FoodEntry[]; workouts: Workout[]; weighIns: WeighIn[] },
  profile: Profile,
  now = Date.now(),
) {
  const goals = { dailyKcal: profile.goals.dailyKcal, dailyProteinG: profile.goals.dailyProteinG }
  const units = profile.unitSystem
  let days = 7
  while (days > 1 && addDays(weekStart, days - 1) > now) days--
  return {
    units:
      units === 'metric'
        ? { weight: 'kg', volume: 'kg lifted (reps × load)' }
        : { weight: 'lb', volume: 'lb lifted (reps × load)' },
    goals: { dailyKcal: goals.dailyKcal ?? null, dailyProteinG: goals.dailyProteinG ?? null },
    period: { inProgress: days < 7, daysCovered: days },
    thisWeek: inUnits(periodStats(weekStart, days, data, goals), units),
    previousWeek: inUnits(periodStats(addDays(weekStart, -7), days, data, goals), units),
  }
}

export type SummaryInput = ReturnType<typeof buildSummaryInput>

export async function generateWeeklySummary(
  weekStart: number,
  input: SummaryInput,
  opts: { ai: AiDeps; signal?: AbortSignal; id: string; now?: number },
): Promise<WeeklySummaryRecord> {
  const r = await parseWith(opts.ai, {
    system: INSIGHTS_SYSTEM,
    user: insightsUser(input),
    schema: WeeklySummarySchema,
    signal: opts.signal,
    maxTokens: 2000,
  })
  const clip = (x: string) => (x.length > MAX_ITEM ? `${x.slice(0, MAX_ITEM - 1).trimEnd()}…` : x)
  const cap = (xs: string[]) =>
    xs
      .map((x) => clip(x.trim()))
      .filter(Boolean)
      .slice(0, 3)
  const headline = clip(r.data.headline.trim())
  if (!headline) throw new AiParseError('The summary came back empty. Try again.')
  return WeeklySummaryRecordSchema.parse({
    id: opts.id,
    weekStart,
    createdAt: opts.now ?? Date.now(),
    headline,
    wins: cap(r.data.wins),
    watchouts: cap(r.data.watchouts),
    suggestions: cap(r.data.suggestions),
    input,
    modelId: r.model,
    promptVersion: INSIGHTS_PROMPT_VERSION,
  })
}
