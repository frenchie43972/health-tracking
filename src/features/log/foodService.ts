import { depsForTask } from '../../ai/parse'
import { analyzeFood, type AnalyzeFoodResult, type FoodPhoto } from '../../nutrition/analyzeFood'
import { getSettings } from '../../settings/store'

/** App wiring for the food pipeline (mocked in UI tests). */
export function runAnalyzeFood(
  input: string | FoodPhoto,
  signal?: AbortSignal,
): Promise<AnalyzeFoodResult> {
  return analyzeFood(input, {
    ai: depsForTask('foodParse'),
    fdcKey: getSettings().fdcApiKey,
    signal,
  })
}
