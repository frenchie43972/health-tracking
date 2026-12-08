import { depsForTask } from '../../ai/parse'
import { analyzeFood, type AnalyzeFoodResult } from '../../nutrition/analyzeFood'
import { getSettings } from '../../settings/store'

/** App wiring for the food pipeline (mocked in UI tests). */
export function runAnalyzeFood(text: string, signal?: AbortSignal): Promise<AnalyzeFoodResult> {
  return analyzeFood(text, {
    ai: depsForTask('foodParse'),
    fdcKey: getSettings().fdcApiKey,
    signal,
  })
}
