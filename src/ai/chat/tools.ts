import type Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { ACTIVITIES, activityLabel } from '../../calc/met'
import {
  DAY_FILTERS,
  addDays,
  dailySeries,
  dayKey,
  muscleGroupTotals,
  nutritionStats,
  startOfDay,
  workoutVolumeKg,
} from '../../calc/trends'
import { kgToLb, round } from '../../calc/units'
import type { HealthDB } from '../../db/db'
import { getProfile } from '../../db/profile'
import type { FoodEntry, UnitSystem, Workout } from '../../schemas/records'
import { formatSets } from '../../workouts/format'

/**
 * Read-only tools for "chat with my data". Each returns compact JSON computed in code (the model
 * never averages or sums rows itself). Nothing here writes to the database.
 *
 * Input schemas stay plain (no min/max/format keywords) so they're valid strict tool schemas;
 * limits are enforced in code and reported back as errors the model can correct.
 */

export interface ToolContext {
  db: HealthDB
  units: UnitSystem
  now: number
}

/** A date range a tool looked at, shown to the person next to the answer. */
export interface ToolRange {
  start: string
  end: string
}

export class ToolInputError extends Error {}

const DateStr = z.string().describe('Local date, YYYY-MM-DD')
const Range = {
  start: DateStr.describe('First day, YYYY-MM-DD'),
  end: DateStr.describe('Last day (inclusive), YYYY-MM-DD'),
}
const MAX_LIST = 50
const clipText = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** "2026-11-03" → local midnight; throws ToolInputError on bad input. */
export function parseDay(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim())
  if (!m) throw new ToolInputError(`"${s}" is not a YYYY-MM-DD date`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(y, mo - 1, d)
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d)
    throw new ToolInputError(`"${s}" is not a real date`)
  return t.getTime()
}

/** Validated inclusive range → day starts, plus the [from, to) timestamp window. */
function resolveRange(r: { start: string; end: string }, maxDays: number) {
  const from = parseDay(r.start)
  const last = parseDay(r.end)
  if (last < from) throw new ToolInputError('end is before start')
  const days: number[] = []
  for (let d = from; d <= last; d = addDays(d, 1)) {
    days.push(d)
    if (days.length > maxDays)
      throw new ToolInputError(
        `Range is longer than ${maxDays} days; use a shorter range or a summary tool`,
      )
  }
  return { days, from, to: addDays(last, 1), range: { start: dayKey(from), end: dayKey(last) } }
}

/** Activity for filtering; records from before M2 only have a kind. */
const activityOf = (w: Workout) => w.activity ?? (w.kind === 'resistance' ? 'resistance' : 'other')

const weightIn = (kg: number, units: UnitSystem) => round(units === 'metric' ? kg : kgToLb(kg), 1)
const weightUnit = (units: UnitSystem) => (units === 'metric' ? 'kg' : 'lb')
const time = (t: number) => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

interface ChatTool<S extends z.ZodObject> {
  name: string
  /** Short label for the UI. */
  label: string
  description: string
  input: S
  run(input: z.infer<S>, ctx: ToolContext): Promise<{ range?: ToolRange; result: unknown }>
}

const tool = <S extends z.ZodObject>(t: ChatTool<S>) => t

export const CHAT_TOOLS = [
  tool({
    name: 'get_overview',
    label: 'Log overview',
    description:
      "What the log covers: the first and last date with food, workouts and weigh-ins (separately), record counts, the person's units and daily targets, and their latest weigh-in. Call this when you need to know which period has data.",
    input: z.object({}),
    async run(_, { db, units }) {
      const span = async (table: 'foodEntries' | 'workouts' | 'weighIns') => {
        const [first, last, count] = await Promise.all([
          db.table(table).orderBy('timestamp').first(),
          db.table(table).orderBy('timestamp').last(),
          db.table(table).count(),
        ])
        return {
          count,
          firstDate: first ? dayKey(first.timestamp) : null,
          lastDate: last ? dayKey(last.timestamp) : null,
        }
      }
      const [profile, food, workouts, weighIns, lastWeigh] = await Promise.all([
        getProfile(db),
        span('foodEntries'),
        span('workouts'),
        span('weighIns'),
        db.weighIns.orderBy('timestamp').last(),
      ])
      return {
        result: {
          units,
          food,
          workouts,
          weighIns,
          targets: {
            dailyKcal: profile.goals.dailyKcal ?? null,
            dailyProteinG: profile.goals.dailyProteinG ?? null,
          },
          latestWeighIn: lastWeigh
            ? {
                date: dayKey(lastWeigh.timestamp),
                weight: weightIn(lastWeigh.kg, units),
                unit: weightUnit(units),
              }
            : null,
        },
      }
    },
  }),

  tool({
    name: 'get_nutrition_summary',
    label: 'Nutrition summary',
    description:
      'Daily averages and totals of calories, protein, carbs, fat, fiber and sodium over a date range (logged days only), the highest- and lowest-calorie days, and how many days met the protein and calorie targets. Optionally only workout days, rest days, resistance (lifting) days or cardio days. Optionally a second range to compare against, with the differences computed. Use this for any average, total or comparison of food intake.',
    input: z.object({
      ...Range,
      days_filter: z.enum(DAY_FILTERS).describe('Which days to include; "all" for every day'),
      compare_start: DateStr.nullable().describe('Start of a range to compare against, or null'),
      compare_end: DateStr.nullable().describe('End of the comparison range, or null'),
    }),
    async run(input, { db }) {
      const goals = (await getProfile(db)).goals
      const summarize = async (r: { start: string; end: string }) => {
        const { days, from, to, range } = resolveRange(r, 731)
        const [food, workouts] = await Promise.all([
          db.foodEntries.where('timestamp').between(from, to, true, false).toArray(),
          db.workouts.where('timestamp').between(from, to, true, false).toArray(),
        ])
        return { range, ...nutritionStats(days, food, workouts, input.days_filter, goals) }
      }
      const main = await summarize(input)
      let comparison: unknown
      if (input.compare_start || input.compare_end) {
        if (!input.compare_start || !input.compare_end)
          throw new ToolInputError('Give both compare_start and compare_end, or neither')
        const other = await summarize({ start: input.compare_start, end: input.compare_end })
        const diff = (a: number | null, b: number | null) =>
          a === null || b === null ? null : round(a - b, 1)
        comparison = {
          ...other,
          difference: {
            note: 'main range minus comparison range',
            avgKcal: diff(main.avgKcal, other.avgKcal),
            avgProteinG: diff(main.avgProteinG, other.avgProteinG),
            avgCarbsG: diff(main.avgCarbsG, other.avgCarbsG),
            avgFatG: diff(main.avgFatG, other.avgFatG),
            avgFiberG: diff(main.avgFiberG, other.avgFiberG),
            daysLogged: main.daysLogged - other.daysLogged,
          },
        }
      }
      return {
        range: main.range,
        result: {
          ...main,
          daysFilter: input.days_filter,
          targets: {
            dailyKcal: goals.dailyKcal ?? null,
            dailyProteinG: goals.dailyProteinG ?? null,
          },
          ...(comparison ? { comparison } : {}),
          note: 'Averages use logged days only. Calories are estimates.',
        },
      }
    },
  }),

  tool({
    name: 'get_daily_totals',
    label: 'Daily totals',
    description:
      'One row per day (up to 93 days): calories, protein, carbs and fat eaten (null when nothing was logged), workouts, workout minutes and active calories burned (low–high). Use it to find specific days, highs and lows, or streaks; use get_nutrition_summary for averages.',
    input: z.object(Range),
    async run(input, { db }) {
      const { days, from, to, range } = resolveRange(input, 93)
      const [food, workouts] = await Promise.all([
        db.foodEntries.where('timestamp').between(from, to, true, false).toArray(),
        db.workouts.where('timestamp').between(from, to, true, false).toArray(),
      ])
      const rows = dailySeries(days, food, workouts).map((p) => ({
        date: dayKey(p.day),
        kcal: p.kcal,
        proteinG: p.proteinG,
        carbsG: p.carbsG,
        fatG: p.fatG,
        workouts: p.workouts,
        workoutMin: p.workoutMin,
        burnKcal: p.workouts ? `${p.burnLow}-${p.burnHigh}` : null,
      }))
      return { range, result: { range, days: rows } }
    },
  }),

  tool({
    name: 'get_food_entries',
    label: 'Food entries',
    description: `Individual food log entries in a date range, newest first (at most ${MAX_LIST}), with what was written, meal, calories, protein and items. Optional case-insensitive text search over the entry text and item names (e.g. "chicken"). totalsOverAllMatches covers every match, including any beyond the ones listed.`,
    input: z.object({
      ...Range,
      search: z.string().nullable().describe('Text to match, or null for all entries'),
    }),
    async run(input, { db }) {
      const { from, to, range } = resolveRange(input, 731)
      const q = input.search?.trim().toLowerCase() || null
      const all = await db.foodEntries
        .where('timestamp')
        .between(from, to, true, false)
        .reverse()
        .sortBy('timestamp')
      const hits = q
        ? all.filter(
            (e) =>
              e.rawText.toLowerCase().includes(q) ||
              e.items.some((i) => i.name.toLowerCase().includes(q)),
          )
        : all
      const r1 = (x: number) => round(x, 1)
      const total = (f: (i: FoodEntry['items'][number]) => number) =>
        r1(hits.reduce((n, e) => n + e.items.reduce((m, i) => m + f(i), 0), 0))
      return {
        range,
        result: {
          range,
          search: q,
          matches: hits.length,
          totalsOverAllMatches: {
            kcal: Math.round(total((i) => i.kcal)),
            proteinG: total((i) => i.proteinG),
            carbsG: total((i) => i.carbsG),
            fatG: total((i) => i.fatG),
            daysWithMatch: new Set(hits.map((e) => startOfDay(e.timestamp))).size,
          },
          shown: Math.min(hits.length, MAX_LIST),
          entries: hits.slice(0, MAX_LIST).map((e) => ({
            date: dayKey(e.timestamp),
            time: time(e.timestamp),
            meal: e.meal,
            text: e.rawText.slice(0, 200),
            kcal: Math.round(e.items.reduce((a, i) => a + i.kcal, 0)),
            proteinG: r1(e.items.reduce((a, i) => a + i.proteinG, 0)),
            items: e.items.slice(0, 20).map((i) => ({
              name: clipText(i.name),
              grams: Math.round(i.grams),
              kcal: Math.round(i.kcal),
              proteinG: r1(i.proteinG),
            })),
          })),
        },
      }
    },
  }),

  tool({
    name: 'get_workouts',
    label: 'Workouts',
    description: `Workouts in a date range: a summary computed in code (count, minutes, active calories burned as a low–high range, volume lifted, working sets per muscle group, count per activity) and the workouts themselves, newest first (at most ${MAX_LIST}) with exercises and sets. Optionally only one activity.`,
    input: z.object({
      ...Range,
      activity: z.enum(ACTIVITIES).nullable().describe('Only this activity, or null for all'),
    }),
    async run(input, { db, units }) {
      const { from, to, range } = resolveRange(input, 731)
      let ws = await db.workouts
        .where('timestamp')
        .between(from, to, true, false)
        .reverse()
        .sortBy('timestamp')
      if (input.activity) ws = ws.filter((w) => activityOf(w) === input.activity)
      const byActivity: Record<string, number> = {}
      for (const w of ws) byActivity[activityOf(w)] = (byActivity[activityOf(w)] ?? 0) + 1
      const volKg = ws.reduce((n, w) => n + workoutVolumeKg(w), 0)
      const wu = weightUnit(units)
      return {
        range,
        result: {
          range,
          summary: {
            workouts: ws.length,
            daysWithWorkouts: new Set(ws.map((w) => startOfDay(w.timestamp))).size,
            minutes: ws.reduce((n, w) => n + w.durationMin, 0),
            activeKcal: `${ws.reduce((n, w) => n + w.kcalLow, 0)}-${ws.reduce((n, w) => n + w.kcalHigh, 0)}`,
            volumeLifted: `${Math.round(units === 'metric' ? volKg : kgToLb(volKg))} ${wu} (reps × load)`,
            setsByMuscle: muscleGroupTotals(ws).sets,
            byActivity,
          },
          shown: Math.min(ws.length, MAX_LIST),
          workouts: ws.slice(0, MAX_LIST).map((w) => ({
            date: dayKey(w.timestamp),
            label: clipText(w.label ?? (w.activity ? activityLabel(w.activity) : w.kind)),
            activity: activityOf(w),
            intensity: w.intensity,
            minutes: w.durationMin,
            activeKcal: `${w.kcalLow}-${w.kcalHigh}`,
            ...(w.distanceM !== undefined
              ? {
                  distance:
                    units === 'metric'
                      ? `${round(w.distanceM / 1000, 2)} km`
                      : `${round(w.distanceM / 1609.344, 2)} mi`,
                }
              : {}),
            exercises: w.exercises
              .slice(0, 20)
              .map((e) => clipText(`${clipText(e.name)}: ${formatSets(e.sets, units)}`, 160)),
          })),
        },
      }
    },
  }),

  tool({
    name: 'get_weight',
    label: 'Weight',
    description:
      'Weigh-ins in a date range (the last one each day; weekly averages instead when the range is over 93 days), with changes computed in code: change between the averages of the first and last 7 days (preferred; null for ranges under 14 days or when either week has no weigh-in) and change from the first to the last weigh-in.',
    input: z.object(Range),
    async run(input, { db, units }) {
      const { days, from, to, range } = resolveRange(input, 1096)
      const ws = await db.weighIns
        .where('timestamp')
        .between(from, to, true, false)
        .sortBy('timestamp')
      const latest = new Map<number, number>()
      for (const w of ws) latest.set(startOfDay(w.timestamp), w.kg)
      const firstW = ws[0]
      const lastW = ws[ws.length - 1]
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
      const within = (a: number, b: number) =>
        [...latest].filter(([d]) => d >= a && d < b).map(([, kg]) => kg)
      const firstAvg = mean(within(from, addDays(from, 7)))
      const lastAvg = mean(within(addDays(to, -7), to))
      const overlap = days.length < 14
      const series =
        days.length <= 93
          ? [...latest].map(([d, kg]) => ({ date: dayKey(d), weight: weightIn(kg, units) }))
          : weekly(latest, from, to).map((w) => ({
              weekOf: dayKey(w.start),
              avgWeight: weightIn(w.kg, units),
              weighIns: w.n,
            }))
      return {
        range,
        result: {
          range,
          unit: weightUnit(units),
          weighIns: ws.length,
          first7DaysAvg: firstAvg === null ? null : weightIn(firstAvg, units),
          last7DaysAvg: lastAvg === null ? null : weightIn(lastAvg, units),
          change:
            firstAvg !== null && lastAvg !== null && !overlap
              ? weightIn(lastAvg - firstAvg, units)
              : null,
          firstWeighIn: firstW
            ? { date: dayKey(firstW.timestamp), weight: weightIn(firstW.kg, units) }
            : null,
          lastWeighIn: lastW
            ? { date: dayKey(lastW.timestamp), weight: weightIn(lastW.kg, units) }
            : null,
          changeFirstToLast:
            firstW && lastW && firstW !== lastW ? weightIn(lastW.kg - firstW.kg, units) : null,
          ...(overlap
            ? { note: 'Range under 14 days: no change computed (the 7-day windows would overlap).' }
            : {}),
          series,
        },
      }
    },
  }),
]

function weekly(latest: Map<number, number>, from: number, to: number) {
  const out: { start: number; kg: number; n: number }[] = []
  for (let s = from; s < to; s = addDays(s, 7)) {
    const e = Math.min(addDays(s, 7), to)
    const kgs = [...latest].filter(([d]) => d >= s && d < e).map(([, kg]) => kg)
    if (kgs.length)
      out.push({ start: s, kg: kgs.reduce((a, b) => a + b, 0) / kgs.length, n: kgs.length })
  }
  return out
}

export type ChatToolName = (typeof CHAT_TOOLS)[number]['name']

/** Tool definitions as sent to the API: strict, stable order and bytes (part of the cache). */
export const API_TOOLS: Anthropic.Tool[] = CHAT_TOOLS.map((t) => {
  const schema = z.toJSONSchema(t.input) as Record<string, unknown>
  delete schema.$schema
  return {
    name: t.name,
    description: t.description,
    input_schema: schema as Anthropic.Tool['input_schema'],
    strict: true,
  }
})

export interface ToolOutcome {
  name: string
  label: string
  input: unknown
  range?: ToolRange
  /** JSON sent back to the model. */
  content: string
  isError: boolean
}

/** Validate and run one tool call. Errors become is_error results the model can react to. */
export async function runTool(
  name: string,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const t = CHAT_TOOLS.find((x) => x.name === name)
  if (!t)
    return { name, label: name, input: rawInput, content: `Unknown tool "${name}"`, isError: true }
  const parsed = t.input.safeParse(rawInput)
  if (!parsed.success)
    return {
      name,
      label: t.label,
      input: rawInput,
      content: `Invalid input: ${z.prettifyError(parsed.error)}`,
      isError: true,
    }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the union of tool inputs is checked by safeParse above
    const out = await t.run(parsed.data as any, ctx)
    return {
      name,
      label: t.label,
      input: parsed.data,
      range: out.range,
      content: JSON.stringify(out.result),
      isError: false,
    }
  } catch (e) {
    if (e instanceof ToolInputError)
      return { name, label: t.label, input: parsed.data, content: e.message, isError: true }
    // A storage failure shouldn't throw away the whole turn; the model can say it couldn't look.
    console.error(`Chat tool ${name} failed`, e)
    return {
      name,
      label: t.label,
      input: parsed.data,
      content: 'The lookup failed (local database error).',
      isError: true,
    }
  }
}
