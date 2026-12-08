/**
 * Live accuracy check for the food pipeline. COSTS MONEY (Claude calls) — run deliberately.
 *
 *   npm run eval                                  # all cases, default route
 *   npm run eval -- rice banana                   # selected case ids
 *   npm run eval -- --model claude-haiku-5-5 --effort medium   # try another route
 *
 * Credentials: ANTHROPIC_API_KEY (or an `ant auth login` profile); FDC_API_KEY optional
 * (falls back to USDA's rate-limited DEMO_KEY). Keys are read from the environment only.
 * Clean runs are appended to tests/fixtures/eval-history.json (no keys, no personal data).
 */
import 'fake-indexeddb/auto'
import Anthropic from '@anthropic-ai/sdk'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_ROUTING, EffortSchema, ModelIdSchema } from '../src/ai/models'
import { FOOD_PROMPT_VERSION } from '../src/ai/prompts/food'
import { sumItems } from '../src/calc/nutrition'
import { analyzeFood } from '../src/nutrition/analyzeFood'

type Range = [number, number]
interface Case {
  id: string
  input: string
  items: Range
  kcal: Range
  proteinG: Range
}

const { values: flags, positionals: only } = parseArgs({
  allowPositionals: true,
  options: { model: { type: 'string' }, effort: { type: 'string' } },
})

const root = resolve(import.meta.dirname, '..')
const fixtures = JSON.parse(readFileSync(resolve(root, 'tests/fixtures/food.json'), 'utf8')) as {
  cases: Case[]
}
const cases = only.length ? fixtures.cases.filter((c) => only.includes(c.id)) : fixtures.cases

const route = {
  model: flags.model ? ModelIdSchema.parse(flags.model) : DEFAULT_ROUTING.foodParse.model,
  effort: flags.effort ? EffortSchema.parse(flags.effort) : DEFAULT_ROUTING.foodParse.effort,
}
const fdcMode = process.env.FDC_API_KEY ? 'personal-key' : 'demo-key'
const ai = { client: new Anthropic(), route }
const inRange = (v: number, [lo, hi]: Range) => v >= lo && v <= hi

const modelsSeen = new Set<string>()
let passed = 0
let errors = 0
const rows: string[] = []
const results: Record<string, unknown>[] = []
for (const c of cases) {
  try {
    const r = await analyzeFood(c.input, { ai, fdcKey: process.env.FDC_API_KEY })
    modelsSeen.add(r.modelId)
    const t = sumItems(r.items)
    // A USDA failure means the run measured estimates, not the pipeline: count it as an error.
    if (r.usdaWarning) errors++
    const ok =
      !r.usdaWarning &&
      inRange(r.items.length, c.items) &&
      inRange(t.kcal, c.kcal) &&
      inRange(t.proteinG, c.proteinG)
    if (ok) passed++
    results.push({
      id: c.id,
      ok,
      items: r.items.length,
      kcal: t.kcal,
      proteinG: t.proteinG,
      sources: r.items.map((i) => i.source),
      ...(r.usdaWarning ? { usdaWarning: r.usdaWarning } : {}),
    })
    rows.push(
      `${ok ? 'PASS' : 'FAIL'}  ${c.id.padEnd(18)} items ${r.items.length} [${c.items.join('–')}]  ` +
        `kcal ${t.kcal} [${c.kcal.join('–')}]  protein ${t.proteinG} [${c.proteinG.join('–')}]  ` +
        `sources ${r.items.map((i) => i.source).join(',') || '-'}` +
        (r.usdaWarning ? `  (USDA: ${r.usdaWarning})` : ''),
    )
    if (!ok)
      for (const i of r.items)
        rows.push(
          `        · ${i.name}: ${i.grams} g, ${i.kcal} kcal, ${i.proteinG} g P (${i.fdcDescription ?? i.source})`,
        )
  } catch (e) {
    errors++
    results.push({ id: c.id, ok: false, error: e instanceof Error ? e.name : 'Error' })
    rows.push(`ERROR ${c.id}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

console.log(rows.join('\n'))
console.log(
  `\n${passed}/${cases.length} passed · ${route.model} (${route.effort}) · ${FOOD_PROMPT_VERSION} · FDC ${fdcMode}`,
)

// Only record clean runs: errors (auth, network, USDA outages) say nothing about accuracy.
const historyPath = resolve(root, 'tests/fixtures/eval-history.json')
if (errors === 0) {
  const history = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : []
  history.push({
    date: new Date().toISOString(),
    model: route.model,
    answeredBy: [...modelsSeen],
    effort: route.effort,
    promptVersion: FOOD_PROMPT_VERSION,
    fdc: fdcMode,
    passed,
    total: cases.length,
    results,
  })
  writeFileSync(historyPath, JSON.stringify(history, null, 2) + '\n')
} else {
  console.log(`${errors} case(s) errored or hit USDA failures; not recorded in eval-history.json`)
}
process.exitCode = passed === cases.length ? 0 : 1
