/**
 * Live accuracy check for workout parsing. COSTS MONEY (Claude calls) — run deliberately.
 *
 *   npm run eval:workout                         # all cases
 *   npm run eval:workout -- 5k-run push-day      # selected case ids
 *   npm run eval:workout -- --model claude-sonnet-5-5 --effort low
 *
 * Credentials: ANTHROPIC_API_KEY (or an `ant auth login` profile), read from the environment.
 * Clean runs are appended to tests/fixtures/eval-history.json (no keys, no personal data).
 */
import Anthropic from '@anthropic-ai/sdk'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_ROUTING, EffortSchema, ModelIdSchema } from '../src/ai/models'
import { WORKOUT_PROMPT_VERSION } from '../src/ai/prompts/workout'
import { analyzeWorkout, burnFor, toWorkoutRecord } from '../src/workouts/analyzeWorkout'

type Range = [number, number]
interface Case {
  id: string
  input: string
  segments: string[][]
  exercises?: { name: string; sets: number; reps?: number; loadKg?: Range }[]
  durationMin: Range
  durationStated?: boolean
  distanceKm?: Range
  kcalMid: Range
}

const { values: flags, positionals: only } = parseArgs({
  allowPositionals: true,
  options: { model: { type: 'string' }, effort: { type: 'string' } },
})
const root = resolve(import.meta.dirname, '..')
const fixtures = JSON.parse(readFileSync(resolve(root, 'tests/fixtures/workout.json'), 'utf8')) as {
  weightKg: number
  cases: Case[]
}
const cases = only.length ? fixtures.cases.filter((c) => only.includes(c.id)) : fixtures.cases
const route = {
  model: flags.model ? ModelIdSchema.parse(flags.model) : DEFAULT_ROUTING.workoutParse.model,
  effort: flags.effort ? EffortSchema.parse(flags.effort) : DEFAULT_ROUTING.workoutParse.effort,
}
const ai = { client: new Anthropic(), route }
const inRange = (v: number, [lo, hi]: Range) => v >= lo && v <= hi

const modelsSeen = new Set<string>()
let passed = 0
let errors = 0
const rows: string[] = []
const results: Record<string, unknown>[] = []
for (const c of cases) {
  try {
    const r = await analyzeWorkout(c.input, { ai })
    modelsSeen.add(r.modelId)
    const problems: string[] = []
    if (r.drafts.length !== c.segments.length)
      problems.push(`segments ${r.drafts.length}/${c.segments.length}`)
    r.drafts.forEach((d, i) => {
      const ok = c.segments[i]
      if (ok && !ok.includes(d.activity))
        problems.push(`segment ${i} ${d.activity} ∉ ${ok.join('|')}`)
    })
    // Match each expected exercise to a different parsed one (first unused match).
    const exercises = r.drafts.flatMap((d) => d.exercises)
    const used = new Set<number>()
    for (const e of c.exercises ?? []) {
      const re = new RegExp(e.name, 'i')
      const idx = exercises.findIndex((x, k) => !used.has(k) && re.test(x.name))
      if (idx < 0) {
        problems.push(`missing ${e.name}`)
        continue
      }
      used.add(idx)
      const found = exercises[idx]!
      if (found.sets.length !== e.sets)
        problems.push(`${found.name} sets ${found.sets.length}/${e.sets}`)
      if (e.reps !== undefined && found.sets.some((s) => s.reps !== e.reps))
        problems.push(`${found.name} reps`)
      if (
        e.loadKg &&
        !found.sets.every((s) => s.loadKg !== undefined && inRange(s.loadKg, e.loadKg!))
      )
        problems.push(`${found.name} load ${found.sets[0]?.loadKg}`)
    }
    if (
      c.durationStated !== undefined &&
      r.drafts.some((d) => d.durationStated !== c.durationStated)
    )
      problems.push(`durationStated should be ${c.durationStated}`)
    const dist = r.drafts.reduce((n, d) => n + (d.distanceKm ?? 0), 0)
    if (c.distanceKm && !inRange(dist, c.distanceKm))
      problems.push(`distance ${dist.toFixed(2)} km`)
    // The saved record must validate too.
    for (const d of r.drafts)
      toWorkoutRecord(d, {
        id: 'eval',
        timestamp: 0,
        rawText: c.input,
        weightKg: fixtures.weightKg,
      })
    const duration = r.drafts.reduce((n, d) => n + d.durationMin, 0)
    const kcal = r.drafts.reduce((n, d) => n + burnFor(d, fixtures.weightKg).kcalMid, 0)
    if (!inRange(duration, c.durationMin))
      problems.push(`duration ${duration} [${c.durationMin.join('–')}]`)
    if (!inRange(kcal, c.kcalMid)) problems.push(`kcal ${kcal} [${c.kcalMid.join('–')}]`)
    const ok = problems.length === 0
    if (ok) passed++
    results.push({
      id: c.id,
      ok,
      duration,
      kcal,
      activities: r.drafts.map((d) => d.activity),
      problems,
    })
    rows.push(
      `${ok ? 'PASS' : 'FAIL'}  ${c.id.padEnd(16)} ${r.drafts.map((d) => `${d.activity}/${d.intensity}/${d.durationMin}m`).join(' + ') || '-'}  kcal ${kcal}` +
        (ok ? '' : `\n        · ${problems.join('; ')}`),
    )
  } catch (e) {
    errors++
    results.push({ id: c.id, ok: false, error: e instanceof Error ? e.name : 'Error' })
    rows.push(`ERROR ${c.id}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

console.log(rows.join('\n'))
console.log(
  `\n${passed}/${cases.length} passed · ${route.model} (${route.effort}) · ${WORKOUT_PROMPT_VERSION}`,
)

const historyPath = resolve(root, 'tests/fixtures/eval-history.json')
if (errors === 0) {
  const history = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : []
  history.push({
    date: new Date().toISOString(),
    suite: 'workout',
    model: route.model,
    answeredBy: [...modelsSeen],
    effort: route.effort,
    promptVersion: WORKOUT_PROMPT_VERSION,
    passed,
    total: cases.length,
    results,
  })
  writeFileSync(historyPath, JSON.stringify(history, null, 2) + '\n')
} else {
  console.log(`${errors} case(s) errored; not recorded in eval-history.json`)
}
process.exitCode = passed === cases.length ? 0 : 1
